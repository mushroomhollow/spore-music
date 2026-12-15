# syntax=docker/dockerfile:1
#
# The Android APK builder — deliberately NOT part of the app images.
#
# The runtime images stay Node-only; this one carries a JDK and the Android SDK
# (~2.5 GB) and exists so that building an APK needs nothing installed on the
# host, and so the signing key and the artifact stay with the deployment instead
# of on whatever machine happened to be to hand. It is behind a compose profile,
# so a normal `docker compose up` never pulls it:
#
#   cd docker
#   docker compose --profile build run --rm builder --check
#   docker compose --profile build run --rm builder build
#
# It is never published. Every operator builds and signs their own.

FROM eclipse-temurin:21-jdk AS builder

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      curl unzip git ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# ─── Android SDK ──────────────────────────────────────────────────────────────
# Versions are arguments so an operator can bump them without editing this file.
#
# The platform has to match the project's compileSdk (35, in
# spore-music-mobile/app/build.gradle.kts): an image carrying a different
# platform makes Gradle try to install the right one at build time, which fails
# on a root-owned SDK directory with "The SDK directory is not writable" —
# *after* it has started a download, which makes it read like a licence problem
# and not a version mismatch.
#
# Build-tools deliberately does NOT follow the compile SDK. It is whatever the
# Android Gradle Plugin wants: AGP 8.7.3's default is 35.0.0 while the project
# compiles against API 35, and installing a "matching" build-tools *removes* the
# component Gradle actually asks for. scripts/build-apk.sh reads the compile SDK
# from the project and checks for exactly these two.
ARG CMDLINE_TOOLS_BUILD=11076708
ARG ANDROID_PLATFORM=android-35
ARG ANDROID_BUILD_TOOLS=35.0.0
# The Android Gradle Plugin asks for a *second* build-tools version: its lint tooling
# pins 34.0.0 independently of the compile SDK, and :app:lintVitalReportRelease — part
# of assembleRelease — fails to resolve without it. The SDK here is root-owned on
# purpose (Gradle must not mutate the image mid-build), so the component has to be
# installed now rather than fetched on demand. ~60 MB.
ARG ANDROID_LINT_BUILD_TOOLS=34.0.0

ENV ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    JAVA_HOME=/opt/java/openjdk

RUN mkdir -p "$ANDROID_HOME/cmdline-tools" \
 && curl -fsSL -o /tmp/cmdline-tools.zip \
      "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS_BUILD}_latest.zip" \
 && unzip -q /tmp/cmdline-tools.zip -d "$ANDROID_HOME/cmdline-tools" \
 && mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest" \
 && rm /tmp/cmdline-tools.zip

# Licence acceptance is unavoidable and happens here, once, at image build time —
# as root, while the directory is still writable by this layer. Gradle runs as
# PUID later, so the tree is left readable by everyone.
RUN yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --licenses > /dev/null \
 && "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" \
      "platform-tools" "platforms;${ANDROID_PLATFORM}" \
      "build-tools;${ANDROID_BUILD_TOOLS}" "build-tools;${ANDROID_LINT_BUILD_TOOLS}" > /dev/null \
 && chmod -R a+rX "$ANDROID_HOME"

ENV PATH="${ANDROID_HOME}/cmdline-tools/latest/bin:${ANDROID_HOME}/platform-tools:${PATH}"

# The repository is bind-mounted here at run time (see compose.yaml), so the
# script, your signing key and the output directory are the host's own files and
# nothing has to be copied out of the container. The APK lands in
# client/public/apk, the directory the web container serves, which is what makes
# it downloadable without an image rebuild.
WORKDIR /repo

ENTRYPOINT ["bash", "spore-music-mobile/scripts/build-apk.sh"]
CMD ["--check"]

#!/usr/bin/env bash
# ─── Spore-Music: build your own Android APK ────────────────────────────────
#
# The project does not publish an app binary. Every server owner builds and
# signs their own APK with their own key: an Android app can only be updated by
# the key that signed it, so an APK shipped from here would lock your phones to
# a key its owner does not control.
#
# Four modes, all of them safe to run twice:
#
#   build-apk.sh --check [--json]   is this machine ready to build?
#   build-apk.sh --init-keystore    create the signing key (once)
#   build-apk.sh --compile          compile the release variant — no key, no signing
#   build-apk.sh build              build, sign, verify, place
#
# `build` asks for the keystore passphrase itself: silent, never echoed, never in
# a command line and never in a log. `--check`, `--compile` and `--json` never
# ask — they need no key. A build started without a terminal to ask on (a pipe, a
# cron job, `docker compose run -T`) stops at once with exit 4 and prints both
# ways to supply the passphrase; it does not wait for input that cannot arrive.
#
# Exit codes — --check: 0 ready · 2 missing toolchain · 3 missing keystore
#                      5 wrapper cannot run · 6 release lint cannot configure
#              build:   0 ok    · 1 failed          · 4 signing-key problem
#
# The APK is always written as spore-music-v<version>.apk, where the version is
# the repository's own VERSION — the same number the app reports and the server
# reports. A filename that changes with the version matters: a stable name is a
# stable URL, and a cache will happily serve the previous release from it.
#
# Nothing here is specific to one machine. On a host with no JDK and no Android
# SDK, every mode of this script runs inside the builder image instead — and the
# passphrase is asked for on the host, before docker starts, because -T is what
# keeps docker from taking the terminal over:
#
#   docker compose --profile build run --rm -T builder --check
#   read -rsp 'Keystore passphrase: ' STORE_PASSWORD; echo
#   export STORE_PASSWORD
#   docker compose --profile build run --rm -T builder build
#   unset STORE_PASSWORD
#
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
MOBILE_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$MOBILE_DIR/.." && pwd)"

VERSION_FILE="$REPO_ROOT/VERSION"
BUILD_GRADLE="$MOBILE_DIR/app/build.gradle.kts"
DEFAULT_KEYSTORE="$MOBILE_DIR/android-keystore.jks"
DEFAULT_OUT="$REPO_ROOT/client/public/apk"
DEFAULT_ALIAS="spore-music"

# The compile SDK comes from the project, not from here: an image (or a host)
# carrying a different platform makes Gradle try to install the right one during
# the build, which fails on an SDK directory it does not own — and the failure
# arrives *after* a download, reading like a licence problem when it is not one.
# Build-tools deliberately does not follow the compile SDK: it is whatever the
# Android Gradle Plugin wants (AGP 8.7.3 wants 35.0.0 while compiling against
# API 35), and installing a "matching" build-tools removes the component Gradle
# actually asks for.
COMPILE_SDK="$(sed -n 's/.*compileSdk[[:space:]]*=[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$BUILD_GRADLE" 2>/dev/null | head -n1)"
COMPILE_SDK="${COMPILE_SDK:-35}"
AGP_BUILD_TOOLS="35.0.0"
# The release build runs lint, and AGP's lint pins its own build-tools version —
# 34.0.0 in AGP 8.7.3 — independently of the compile SDK. One build therefore needs two
# components, and the SDK directory is root-owned, so a missing one cannot be fetched on
# demand: it fails at configuration with "The SDK directory is not writable".
LINT_BUILD_TOOLS="34.0.0"

# ─── Output helpers ──────────────────────────────────────────────────────────
say()  { printf '%s\n' "$*"; }
step() { printf '\n=== %s\n' "$*"; }
warn() { printf '  ! %s\n' "$*" >&2; }
die()  { printf '  ERROR: %s\n' "$*" >&2; exit "${2:-1}"; }

# ─── The passphrase ──────────────────────────────────────────────────────────
# Read here and kept in this shell: never echoed, never written to a file or a
# log, and never an argument to any command — keytool takes it from the
# environment (-storepass:env) and so does Gradle, so it cannot be read out of
# `ps` or out of shell history. See resolve_passphrase for the one prompt.
PASSPHRASE=""

terminal_echo_on() { stty echo 2>/dev/null || true; }

# prompt_secret <label> <varname> — one line with echo off for exactly as long as
# it is being typed. The traps are the point of this function: Ctrl-C during a
# prompt must not leave the operator's terminal muted, because the next thing
# they type is invisible and that reads as a broken shell.
prompt_secret() {
  local label="$1" var="$2" value=""
  trap 'terminal_echo_on; printf "\n"; exit 130' INT
  trap 'terminal_echo_on; printf "\n"; exit 143' TERM
  stty -echo 2>/dev/null || true
  printf '%s' "$label"
  if ! IFS= read -r value; then
    terminal_echo_on
    trap - INT TERM
    printf '\n'
    return 1
  fi
  terminal_echo_on
  trap - INT TERM
  printf '\n'
  printf -v "$var" '%s' "$value"
}

# The message a build with no way to ask prints — at once. A build that starts
# and then waits for a passphrase nothing can deliver is what "it hung" looks
# like from outside.
#
# One message, not one per platform. The person reading this is holding a command
# that cannot prompt, and the only place a terminal can still exist is the shell
# they launched it from — so the instructions are that terminal's, in full, and
# they are the same wherever this prints. A message that changed shape inside a
# container would be right in one environment and wrong in the other, and which
# one you got would depend on something you cannot see from the output.
#
# The four lines are a sequence, not a menu. `docker compose run -T` gives the
# container no terminal on purpose — an allocated TTY takes the operator's
# terminal over and leaves piped output showing nothing — so nothing inside can
# ask, and the passphrase is typed on the host first. It is then *exported*,
# because compose substitutes ${STORE_PASSWORD} from the environment: a variable
# set by `read` alone is invisible to the compose process, and the next run would
# fail in exactly this place for no visible reason.
cannot_ask_for_passphrase() {
  die "no keystore passphrase, and this build was started without a terminal.

  $KEYSTORE signs this APK, and its passphrase is the one thing this script will
  not invent. Nothing was built, and nothing is waiting for input.

  Give it the passphrase in the environment — it is read from there, so it is not
  part of the command you type and does not land in shell history:

      STORE_PASSWORD='***' <the same command you just ran>

  Or ask for it where a terminal still exists: on the host, before docker starts.
  There is nothing inside the container to ask — \`-T\` allocates no terminal on
  purpose — and compose passes STORE_PASSWORD in only if it is exported, so these
  four lines are one sequence. From the directory holding your compose file:

      read -rsp 'Keystore passphrase: ' STORE_PASSWORD; echo
      export STORE_PASSWORD
      docker compose --profile build run --rm -T builder build
      unset STORE_PASSWORD

  --check, --compile and --json never ask: none of them needs the passphrase." 4
}

resolve_passphrase() { # sets PASSPHRASE; prompts only when there is a terminal
  if [ -n "${STORE_PASSWORD:-}" ]; then
    PASSPHRASE="$STORE_PASSWORD"
    return 0
  fi
  # --json is the machine-readable contract and must never block on a human.
  if [ "$JSON" = 1 ] || [ ! -t 0 ]; then cannot_ask_for_passphrase; fi
  prompt_secret 'Keystore passphrase (not echoed): ' PASSPHRASE \
    || die "no passphrase entered — nothing was built" 4
  [ -n "$PASSPHRASE" ] || die "no passphrase entered — nothing was built" 4
}

# ─── Context helpers ─────────────────────────────────────────────────────────
# Inside the builder image this script is reached as a compose service, not as a
# path: the working directory is /repo and ./scripts/ is the repository's own
# scripts/ directory, which holds no such file — so a hint aimed at the path
# fails in a more confusing way than one aimed at the compose service.
in_container() { [ -f /.dockerenv ] || [ -f /run/.containerenv ]; }

next_command() { # next_command <args…> — the command a human should type next
  # -T everywhere it appears: `docker compose run` without it allocates a TTY,
  # which takes the operator's terminal over and hides output that is piped.
  # With -T the container cannot prompt, so the passphrase is exported on the
  # host first — that is why the build suggestion is two lines, not one.
  if in_container; then
    printf 'docker compose --profile build run --rm -T builder %s   # in the directory holding your compose file' "$*"
  else
    printf './scripts/build-apk.sh %s   # from spore-music-mobile/' "$*"
  fi
}

dir_writable() { # 0 when this script could create and write in <dir>
  local d="$1"
  while [ ! -d "$d" ] && [ "$d" != "/" ]; do d="$(dirname "$d")"; done
  [ -w "$d" ]
}

# This script writes the key and the APK into the checkout, so it has to be able
# to. Checked before a passphrase is typed and before anything is built: failing
# here used to be a bare "mkdir: Permission denied" naming neither the directory,
# the uid, nor the fix.
require_writable() { # require_writable <dir> <what>
  local dir="$1" what="$2" owner
  dir_writable "$dir" && return 0
  owner="$(stat -c '%u:%g' "$dir" 2>/dev/null || stat -c '%u:%g' "$(dirname "$dir")" 2>/dev/null || echo unknown)"
  die "cannot write $what at $dir
  that path is owned by ${owner}, and this script is running as uid $(id -u).
  Run the build as the checkout's owner, or give that owner the tree:
      chown -R <uid>:<gid> $REPO_ROOT
  with the Docker builder the uid that matters is PUID/PGID from docker/.env
  (default 1000:1000). If you also run git as another user, allow the tree:
      git config --global --add safe.directory $REPO_ROOT" 4
}

usage() {
  # The header comment is the help text: print it up to the rule that closes it.
  # The range is found rather than hard-coded — a fixed line range silently drops
  # the last paragraphs the first time the header grows.
  local end
  end="$(awk 'NR > 2 && /^# ─/ { print NR; exit }' "$0")"
  [ -n "$end" ] && sed -n "2,$((end - 1))p" "$0" | sed 's/^# \{0,1\}//'
  cat <<'USAGE'

Options:
  --keystore <path>   signing key (default: spore-music-mobile/android-keystore.jks)
  --alias <name>      key alias inside the keystore (default: spore-music)
  --out <dir>         where to place the APK (default: client/public/apk)
  --api-url <url>     pre-fill the server address the app starts with
  --force             overwrite an APK that already exists for this version
  --json              with --check: machine-readable output (never prompts)
  -h, --help          this text

Environment:
  STORE_FILE          signing key path (the same variable the Gradle build reads)
  STORE_PASSWORD      keystore passphrase — otherwise `build` asks for it
  KEY_ALIAS           key alias (default: spore-music)
  KEY_PASSWORD        key passphrase (defaults to STORE_PASSWORD)
  ANDROID_HOME        Android SDK root (probed at the usual locations if unset)
  JAVA_HOME           JDK 17 or newer (a JDK on PATH is found too)

`build` prompts only when it has a terminal. The passphrase is read without echo,
kept in the script's own memory, handed to keytool through the environment and to
Gradle the same way — never as an argument, never written to a file or a log.

Examples on a machine with a JDK and the SDK:
  cd spore-music-mobile
  ./scripts/build-apk.sh --check
  ./scripts/build-apk.sh --init-keystore
  ./scripts/build-apk.sh build               # asks for the passphrase

Examples with nothing installed — the builder image has both. -T is not optional
here: without it `docker compose run` allocates a pseudo-TTY, which takes your
terminal over and swallows output that is being piped, so the passphrase is asked
for on the host first and passed in the environment:
  cd docker
  docker compose --profile build build builder
  docker compose --profile build run --rm -T builder --check
  read -rsp 'Keystore passphrase: ' STORE_PASSWORD; echo
  export STORE_PASSWORD
  docker compose --profile build run --rm -T builder build
  unset STORE_PASSWORD
USAGE
}

# ─── Args ────────────────────────────────────────────────────────────────────
MODE=""
KEYSTORE="${STORE_FILE:-$DEFAULT_KEYSTORE}"
ALIAS="${KEY_ALIAS:-$DEFAULT_ALIAS}"
OUT_DIR="$DEFAULT_OUT"
API_URL=""
FORCE=0
JSON=0

while [ $# -gt 0 ]; do
  case "$1" in
    --check)         MODE="check" ;;
    --init-keystore) MODE="init-keystore" ;;
    --compile)       MODE="compile" ;;
    build)           MODE="build" ;;
    --keystore)      KEYSTORE="${2:?--keystore needs a path}"; shift ;;
    --alias)         ALIAS="${2:?--alias needs a name}"; shift ;;
    --out)           OUT_DIR="${2:?--out needs a directory}"; shift ;;
    --api-url)       API_URL="${2:?--api-url needs a url}"; shift ;;
    --force)         FORCE=1 ;;
    --json)          JSON=1 ;;
    -h|--help)       usage; exit 0 ;;
    -*)              die "unknown option: $1" ;;
    *)               die "unknown argument: $1" ;;
  esac
  shift
done

[ -n "$MODE" ] || { usage; exit 1; }

# ─── Version ─────────────────────────────────────────────────────────────────
read_version() {
  [ -f "$VERSION_FILE" ] || return 1
  tr -d '[:space:]' < "$VERSION_FILE"
}

VERSION="$(read_version || true)"
[ -n "$VERSION" ] || die "cannot read $VERSION_FILE — it is the project's one version number"
APK_NAME="spore-music-v${VERSION}.apk"
VERSION_CODE="$(sed -n 's/.*versionCode[[:space:]]*=[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$BUILD_GRADLE" 2>/dev/null | head -n1)"
VERSION_CODE="${VERSION_CODE:-unknown}"

# ─── Toolchain discovery ─────────────────────────────────────────────────────
PKG_HINT_JAVA=""
PKG_HINT_SDK=""

detect_pkg_manager() {
  for pm in pacman apt-get dnf zypper apk brew; do
    command -v "$pm" >/dev/null 2>&1 && { echo "$pm"; return; }
  done
  echo ""
}

hint_java() {
  case "$(detect_pkg_manager)" in
    pacman)  PKG_HINT_JAVA="sudo pacman -S jdk21-openjdk" ;;
    apt-get) PKG_HINT_JAVA="sudo apt update && sudo apt install -y openjdk-21-jdk" ;;
    dnf)     PKG_HINT_JAVA="sudo dnf install -y java-21-openjdk-devel" ;;
    zypper)  PKG_HINT_JAVA="sudo zypper install -y java-21-openjdk-devel" ;;
    apk)     PKG_HINT_JAVA="sudo apk add openjdk21" ;;
    brew)    PKG_HINT_JAVA="brew install openjdk@21" ;;
    *)       PKG_HINT_JAVA="install a JDK 17 or newer (21 recommended)" ;;
  esac
}

hint_sdk() {
  PKG_HINT_SDK="install the Android SDK command-line tools, then:
    sdkmanager --licenses
    sdkmanager 'platform-tools' 'build-tools;$AGP_BUILD_TOOLS' 'platforms;android-$COMPILE_SDK'
  (the compile SDK — $COMPILE_SDK, from app/build.gradle.kts — and build-tools are
  not the same number: build-tools is whatever the Gradle plugin asks for)
  and export ANDROID_HOME to the SDK root"
}

JAVA_BIN=""
JAVA_VERSION_STR=""
find_java() {
  local candidates=()
  [ -n "${JAVA_HOME:-}" ] && candidates+=("$JAVA_HOME/bin/java")
  for dir in /usr/lib/jvm/*/bin/java; do [ -x "$dir" ] && candidates+=("$dir"); done
  command -v java >/dev/null 2>&1 && candidates+=("$(command -v java)")

  local bin
  for bin in ${candidates+"${candidates[@]}"}; do
    if [ -x "$bin" ] && "$bin" -version >/dev/null 2>&1; then
      JAVA_BIN="$bin"
      if [ -z "${JAVA_HOME:-}" ]; then
        JAVA_HOME="$(cd "$(dirname "$bin")/.." && pwd)"
        export JAVA_HOME
      fi
      JAVA_VERSION_STR="$("$bin" -version 2>&1 | head -n1)"
      return 0
    fi
  done
  return 1
}

ANDROID_SDK=""
find_sdk() {
  local dir
  for dir in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" /opt/android-sdk \
             "$HOME/Android/Sdk" "$HOME/Android/sdk" "$HOME/Library/Android/sdk"; do
    if [ -n "$dir" ] && [ -d "$dir" ]; then
      ANDROID_SDK="$dir"
      export ANDROID_HOME="$dir"
      return 0
    fi
  done
  return 1
}

BUILD_TOOLS=""
find_build_tools() {
  [ -n "$ANDROID_SDK" ] || return 1
  local latest
  if [ -d "$ANDROID_SDK/build-tools/$AGP_BUILD_TOOLS" ]; then
    BUILD_TOOLS="$ANDROID_SDK/build-tools/$AGP_BUILD_TOOLS"
    return 0
  fi
  latest="$(ls -1 "$ANDROID_SDK/build-tools" 2>/dev/null | sort -V | tail -n1)"
  [ -n "$latest" ] || return 1
  BUILD_TOOLS="$ANDROID_SDK/build-tools/$latest"
}

APKSIGNER=""
read_version_code() { # read_version_code <apk> — the versionCode inside an APK
  local apk="$1" tool out
  for tool in "${BUILD_TOOLS:-/nonexistent}/aapt2" "${BUILD_TOOLS:-/nonexistent}/aapt" aapt2 aapt; do
    [ -x "$tool" ] || continue
    out="$("$tool" dump badging "$apk" 2>/dev/null | sed -n "s/.*versionCode='\([0-9][0-9]*\)'.*/\1/p" | head -n1)"
    if [ -n "$out" ]; then printf '%s' "$out"; return 0; fi
  done
  return 1
}

highest_version_code_in() { # highest_version_code_in <dir> — the newest build already published
  local dir="$1" apk code max=""
  for apk in "$dir"/spore-music-v*.apk; do
    [ -f "$apk" ] || continue
    code="$(read_version_code "$apk" || true)"
    if [ -n "$code" ] && { [ -z "$max" ] || [ "$code" -gt "$max" ]; }; then max="$code"; fi
  done
  printf '%s' "$max"
}

# The wrapper is part of the toolchain, not a convenience: `./gradlew` cannot start
# without its JAR, and when that JAR is missing the failure arrives *after* the passphrase
# has been accepted — which reads like a signing problem. So it is checked by running it.
wrapper_state() { # 0 ok · 1 the JAR is not in the tree · 2 the wrapper cannot start
  [ -f "$MOBILE_DIR/gradle/wrapper/gradle-wrapper.jar" ] || return 1
  local runner=(./gradlew --version)
  command -v timeout >/dev/null 2>&1 && runner=(timeout 180 ./gradlew --version)
  ( cd "$MOBILE_DIR" && "${runner[@]}" >/dev/null 2>&1 ) || return 2
  return 0
}

find_apksigner() {
  if [ -n "$BUILD_TOOLS" ] && [ -x "$BUILD_TOOLS/apksigner" ]; then
    APKSIGNER="$BUILD_TOOLS/apksigner"
    return 0
  fi
  command -v apksigner >/dev/null 2>&1 && { APKSIGNER="$(command -v apksigner)"; return 0; }
  return 1
}

PLATFORM_DIR=""
find_platform() {
  [ -n "$ANDROID_SDK" ] || return 1
  # Exactly the compile SDK, not merely the newest platform installed: a machine
  # with only an older platform passes a check that looks for any of them, then
  # fails inside Gradle after Gradle has tried to download the right one.
  local dir="$ANDROID_SDK/platforms/android-$COMPILE_SDK"
  [ -d "$dir" ] || return 1
  PLATFORM_DIR="$dir"
}

KEYTOOL=""
find_keytool() {
  local candidates=()
  [ -n "${JAVA_HOME:-}" ] && candidates+=("$JAVA_HOME/bin/keytool")
  command -v keytool >/dev/null 2>&1 && candidates+=("$(command -v keytool)")
  local bin
  for bin in ${candidates+"${candidates[@]}"}; do
    [ -x "$bin" ] && { KEYTOOL="$bin"; return 0; }
  done
  return 1
}

fingerprint_of() { # SHA-256 of the signing certificate, so two builds compare without the key
  [ -n "$KEYTOOL" ] || return 1
  local ks="$1" pass="$2" alias="$3"
  # The passphrase reaches keytool through the environment (-storepass:env), not
  # as an argument: `ps` shows every user on the machine the full command line.
  SPORE_KEYTOOL_PASS="$pass" "$KEYTOOL" -list -v -keystore "$ks" -alias "$alias" \
    -storepass:env SPORE_KEYTOOL_PASS 2>/dev/null \
    | awk '/SHA256:/ {print $2; exit}'
}

keystore_present() { [ -f "$KEYSTORE" ]; }

# ─── Mode: --check ───────────────────────────────────────────────────────────
run_check() {
  local ready=1 exit_code=0
  # The banner goes first, before the probes rather than after them: this check
  # ends in a real Gradle configuration, which takes seconds, and output that
  # appears under no heading at all reads as the script having stopped.
  [ "$JSON" = 1 ] || step "Readiness check"
  find_java || true
  find_sdk || true
  find_build_tools || true
  find_apksigner || true
  find_platform || true
  find_keytool || true
  hint_java
  hint_sdk

  local ks_present="no" ks_fp=""
  if keystore_present; then
    ks_present="yes"
    if [ -n "$KEYTOOL" ] && [ -n "${STORE_PASSWORD:-}" ]; then
      ks_fp="$(fingerprint_of "$KEYSTORE" "$STORE_PASSWORD" "$ALIAS" || true)"
    fi
  fi

  [ -n "$JAVA_BIN" ] && [ -n "$ANDROID_SDK" ] && [ -n "$BUILD_TOOLS" ] \
    && [ -n "$APKSIGNER" ] && [ -n "$PLATFORM_DIR" ] || ready=0
  if [ "$ready" = 0 ]; then exit_code=2
  elif ! keystore_present; then ready=0; exit_code=3
  fi

  # A toolchain that cannot start the build is not ready, whatever else is present.
  wrapper_state
  local wrapper_code=$?
  local wrapper_msg
  case "$wrapper_code" in
    0) wrapper_msg="ok" ;;
    1) wrapper_msg="MISSING — gradle/wrapper/gradle-wrapper.jar is not in the tree" ;;
    *) wrapper_msg="cannot start — ./gradlew --version failed" ;;
  esac
  if [ "$wrapper_code" != 0 ] && [ "$exit_code" != 2 ]; then ready=0; exit_code=5; fi

  # Lint's build-tools, then the proof: configure the release task graph. The component
  # check is fast and names what is missing; the configuration probe is what actually
  # catches "the inventory looked fine but the build cannot resolve". Same lesson as the
  # wrapper: a check that only reads an inventory cannot say a build will run.
  local lint_dir="${ANDROID_SDK:-}/build-tools/${LINT_BUILD_TOOLS}"
  local lint_tools_state="missing (build-tools;${LINT_BUILD_TOOLS})"
  if [ -n "${ANDROID_SDK:-}" ] && [ -d "$lint_dir" ]; then
    lint_tools_state="ok (build-tools;${LINT_BUILD_TOOLS})"
  fi
  local lint_probe="not run"
  if [ "$exit_code" = 0 ] || [ "$exit_code" = 5 ]; then
    local lint_runner=(./gradlew :app:lintVitalRelease --dry-run -q)
    command -v timeout >/dev/null 2>&1 && lint_runner=(timeout 300 ./gradlew :app:lintVitalRelease --dry-run -q)
    if ( cd "$MOBILE_DIR" && "${lint_runner[@]}" >/dev/null 2>&1 ); then
      lint_probe="ok"
    else
      lint_probe="FAILED"
      ready=0
      exit_code=6
    fi
  fi

  if [ "$JSON" = 1 ]; then
    printf '{\n'
    printf '  "ready": %s,\n' "$([ "$exit_code" = 0 ] && echo true || echo false)"
    printf '  "exitCode": %s,\n' "$exit_code"
    printf '  "version": "%s",\n' "$VERSION"
    printf '  "versionCode": "%s",\n' "$VERSION_CODE"
    printf '  "apkName": "%s",\n' "$APK_NAME"
    printf '  "java": %s,\n' "$([ -n "$JAVA_BIN" ] && printf '"%s"' "$JAVA_BIN" || echo null)"
    printf '  "javaHome": %s,\n' "$([ -n "${JAVA_HOME:-}" ] && printf '"%s"' "$JAVA_HOME" || echo null)"
    printf '  "sdk": %s,\n' "$([ -n "$ANDROID_SDK" ] && printf '"%s"' "$ANDROID_SDK" || echo null)"
    printf '  "buildTools": %s,\n' "$([ -n "$BUILD_TOOLS" ] && printf '"%s"' "$BUILD_TOOLS" || echo null)"
    printf '  "platform": %s,\n' "$([ -n "$PLATFORM_DIR" ] && printf '"%s"' "$PLATFORM_DIR" || echo null)"
    printf '  "lintBuildTools": %s,\n' "$([ "${lint_tools_state#ok}" != "$lint_tools_state" ] && echo '"ok"' || echo '"missing"')"
    printf '  "lintConfigure": "%s",\n' "$lint_probe"
    printf '  "gradleWrapper": %s,\n' "$([ "$wrapper_code" = 0 ] && echo '"ok"' || { [ "$wrapper_code" = 1 ] && echo '"missing"' || echo '"failed"'; })"
    printf '  "apksigner": %s,\n' "$([ -n "$APKSIGNER" ] && printf '"%s"' "$APKSIGNER" || echo null)"
    printf '  "keystore": {"path": "%s", "present": %s, "alias": "%s", "sha256": %s},\n' \
      "$KEYSTORE" "$([ "$ks_present" = yes ] && echo true || echo false)" "$ALIAS" \
      "$([ -n "$ks_fp" ] && printf '"%s"' "$ks_fp" || echo null)"
    printf '  "outDir": "%s"\n' "$OUT_DIR"
    printf '}\n'
    exit "$exit_code"
  fi

  say "  version            ${VERSION} (versionCode ${VERSION_CODE})"
  say "  apk name           ${APK_NAME}"
  say "  java               ${JAVA_BIN:-MISSING}  ${JAVA_VERSION_STR}"
  say "  android sdk        ${ANDROID_SDK:-MISSING}"
  say "  build-tools        ${BUILD_TOOLS:-MISSING}"
  say "  platform           ${PLATFORM_DIR:-MISSING (platforms/android-$COMPILE_SDK is what the project compiles against)}"
  say "  lint build-tools   ${lint_tools_state}"
  say "  lint configure     ${lint_probe}"
  say "  gradle wrapper     ${wrapper_msg}"
  say "  apksigner          ${APKSIGNER:-MISSING}"
  say "  keystore           ${KEYSTORE}"
  say "  keystore present   ${ks_present}${ks_fp:+  (sha256 ${ks_fp})}"
  say "  output directory   ${OUT_DIR}"
  dir_writable "$(dirname "$KEYSTORE")" \
    || warn "the signing-key directory is not writable by uid $(id -u): $(dirname "$KEYSTORE")"
  dir_writable "$OUT_DIR" \
    || warn "the APK output directory is not writable by uid $(id -u): $OUT_DIR"

  if [ "$exit_code" = 2 ]; then
    say ""
    say "  Missing toolchain. Install it with:"
    [ -n "$JAVA_BIN" ]   || say "    ${PKG_HINT_JAVA}"
    [ -n "$ANDROID_SDK" ] || say "    ${PKG_HINT_SDK}"
    say ""
    say "  Or install nothing at all and build in the container:"
    say "    cd docker && docker compose --profile build build builder"
    say "    docker compose --profile build run --rm -T builder build"
  elif [ "$exit_code" = 6 ]; then
    say ""
    say "  The release build cannot configure: ${lint_probe} on :app:lintVitalRelease"
    say ""
    say "  assembleRelease runs lint, and lint needs build-tools;${LINT_BUILD_TOOLS} — a"
    say "  second component beside the one the compile SDK uses (${AGP_BUILD_TOOLS}). The"
    say "  builder image installs both; a host SDK may have only one:"
    say ""
    say "    sdkmanager \"build-tools;${LINT_BUILD_TOOLS}\""
    say ""
    say "  Or install nothing and use the container:"
    say "    cd docker && docker compose --profile build build builder"
  elif [ "$exit_code" = 5 ]; then
    say ""
    say "  The build cannot start: ${wrapper_msg}"
    say ""
    say "  The Gradle wrapper JAR is tracked in this repository on purpose — it is the only"
    say "  way a clone builds without a preinstalled Gradle. If this tree has lost it:"
    say ""
    say "    git checkout -- spore-music-mobile/gradle/wrapper/gradle-wrapper.jar"
    say ""
    say "  If the JAR is present and the wrapper still fails, its own output says why:"
    say "    cd spore-music-mobile && ./gradlew --version"
  elif [ "$exit_code" = 3 ]; then
    say ""
    say "  No signing key yet. Create one — this is the key that identifies you to"
    say "  every phone you install the app on, and the only one that can update an"
    say "  install you have already made:"
    say ""
    if in_container; then
      say "  -T allocates no terminal, so the prompt cannot run in here: export the"
      say "  passphrase you want on the host first, then run the same command."
      say ""
      say "    read -rsp 'New keystore passphrase: ' STORE_PASSWORD; echo"
      say "    export STORE_PASSWORD"
      say "    $(next_command --init-keystore)"
      say "    unset STORE_PASSWORD"
    else
      say "    $(next_command --init-keystore)"
      say ""
      say "  It asks for the passphrase twice, without echo."
    fi
  else
    say ""
    say "  Ready to build."
    if in_container; then
      say "  Ask for the passphrase here, before the container starts. A bare"
      say "  \`docker compose run\` gives the container a terminal of its own, which is"
      say "  what leaves a piped build looking frozen; with -T there is none to ask on:"
      say ""
      say "    read -rsp 'Keystore passphrase: ' STORE_PASSWORD; echo"
      say "    export STORE_PASSWORD"
      say "    $(next_command build)"
      say "    unset STORE_PASSWORD"
    else
      say "    $(next_command build)"
      say ""
      say "  It asks for the passphrase itself: silent, not echoed, not in the command."
    fi
    say ""
    say "  To prove the app compiles first — no key, no signing, a couple of minutes:"
    say "    $(next_command --compile)"
  fi
  exit "$exit_code"
}

# ─── Mode: --init-keystore ───────────────────────────────────────────────────
run_init_keystore() {
  if keystore_present; then
    die "a keystore already exists at $KEYSTORE — keeping it.

  Replacing it would make every app you have already installed unable to update
  (Android refuses a build signed by a different key). Delete it deliberately if
  that is really what you want." 4
  fi

  find_java || { hint_java; die "no JDK found. Install one first:
    $PKG_HINT_JAVA" 2; }
  found_keytool() { find_keytool; }
  found_keytool || die "keytool not found — it ships with the JDK, so check \$JAVA_HOME" 2
  require_writable "$(dirname "$KEYSTORE")" "the signing key"

  # The banner comes before the prompt, not after it: it is what says the script
  # is waiting for input on purpose rather than doing something invisible.
  step "Creating the signing key"

  local pass="${STORE_PASSWORD:-}"
  if [ -z "$pass" ]; then
    if [ "$JSON" = 1 ] || [ ! -t 0 ]; then
      die "no passphrase for the new keystore, and this run has no terminal to ask on.

  Choose it and put it in the environment (it is read from there, never from an
  argument, so it stays out of \`ps\` and out of shell history):

      STORE_PASSWORD='***' ./scripts/build-apk.sh --init-keystore

  In the builder container \`-T\` allocates no terminal, so set it on the host and
  the compose file passes it into the container." 4
    fi
    prompt_secret 'Choose a passphrase for the keystore (min 6 chars, not echoed): ' pass \
      || die "no passphrase entered — no key was created" 4
    local again
    prompt_secret 'Repeat it: ' again || die "no passphrase entered — no key was created" 4
    [ "$pass" = "$again" ] || die "the passphrases did not match — no key was created" 4
    [ "${#pass}" -ge 6 ] || die "use at least 6 characters — no key was created" 4
  fi

  mkdir -p "$(dirname "$KEYSTORE")"
  # Both passwords reach keytool through the environment (-storepass:env): an
  # argument would be readable in `ps` by every user on the machine.
  if ! SPORE_KEYTOOL_PASS="$pass" "$KEYTOOL" -genkeypair -v \
    -keystore "$KEYSTORE" \
    -alias "$ALIAS" \
    -keyalg RSA -keysize 4096 -validity 10000 \
    -storepass:env SPORE_KEYTOOL_PASS -keypass:env SPORE_KEYTOOL_PASS \
    -dname "CN=Spore-Music self-hosted, OU=Android, O=self-hosted, L=, ST=, C=" >/dev/null
  then
    die "keytool could not create the keystore at $KEYSTORE (its output is above)" 4
  fi
  chmod 600 "$KEYSTORE"

  local fp; fp="$(fingerprint_of "$KEYSTORE" "$pass" "$ALIAS" || true)"
  say "  created   $KEYSTORE  (chmod 600)"
  say "  alias     $ALIAS"
  [ -n "$fp" ] && say "  sha256    $fp"
  say ""
  say "  Back this file up somewhere safe, and never commit it (the repository"
  say "  gitignores *.jks and *.keystore). Anyone who has it can sign a build"
  say "  your phones will accept as an update."
  say ""
  say "  Next: $(next_command build)"
}

# ─── Mode: build ─────────────────────────────────────────────────────────────
# ─── Mode: --compile ────────────────────────────────────────────────────────
# Compilation does not touch the signing key, so this answers "does the app build?"
# on any machine, in a couple of minutes, without a key, a phone or an operator. Every
# Kotlin error in the tree is reported in one pass, which is what makes it worth running
# before a build instead of discovering the same thing through a signing prompt and a
# failed assembleRelease.
run_compile() {
  find_java || die "no JDK on this machine — see --check (or use the container)" 2
  find_sdk  || die "no Android SDK on this machine — see --check (or use the container)" 2
  wrapper_state || die "the Gradle wrapper cannot start — see --check" 5

  step "Compiling the release variant"
  say "  gradle: :app:compileReleaseKotlin (no signing, no key needed)…"
  ( cd "$MOBILE_DIR" && ./gradlew --no-daemon :app:compileReleaseKotlin ) \
    || die "compilation failed (its output is above).
  Nothing here needs the signing key, so this can be run at any time:" 1
  say ""
  say "  The app compiles."
}

run_build() {
  # Each banner is printed before the work it names. On a first build the gap
  # between steps is minutes long, and output with no heading over it is exactly
  # what "it has stopped" looks like from the outside.
  step "1/4  Signing key"
  say "  version ${VERSION} (versionCode ${VERSION_CODE}) · ${APK_NAME}"

  if ! keystore_present; then
    die "no signing key at $KEYSTORE. Create one first:
    $(next_command --init-keystore)" 4
  fi

  # Asked for before the toolchain is probed and long before Gradle starts: a
  # mistyped passphrase must cost a second, and a prompt behind a five-minute
  # build is indistinguishable from a hang.
  resolve_passphrase

  step "2/4  Toolchain"
  find_java || { hint_java; die "no JDK found. Install one:
    $PKG_HINT_JAVA" 2; }
  find_keytool || die "keytool not found — it ships with the JDK, so check \$JAVA_HOME" 2
  # One keytool call, still before anything is built: a passphrase that does not
  # open the keystore fails here rather than at the end of a Gradle build.
  fingerprint_of "$KEYSTORE" "$PASSPHRASE" "$ALIAS" >/dev/null 2>&1 \
    || die "the keystore at $KEYSTORE did not open with that passphrase (or has no alias '$ALIAS')" 4
  find_sdk || { hint_sdk; die "no Android SDK found (ANDROID_HOME unset and no SDK at the usual paths):
    $PKG_HINT_SDK" 2; }
  find_build_tools || { hint_sdk; die "no build-tools in $ANDROID_SDK:
    $PKG_HINT_SDK" 2; }
  find_platform || { hint_sdk; die "no Android platform android-$COMPILE_SDK in $ANDROID_SDK/platforms:
    the project compiles against API $COMPILE_SDK (spore-music-mobile/app/build.gradle.kts),
    and Gradle cannot install it into an SDK directory it does not own.
    $PKG_HINT_SDK" 2; }
  find_apksigner || die "apksigner not found (expected in $BUILD_TOOLS)" 2
  require_writable "$(dirname "$KEYSTORE")" "the signing key"
  require_writable "$OUT_DIR" "the APK"
  say "  java        ${JAVA_BIN}  ${JAVA_VERSION_STR}"
  say "  android sdk ${ANDROID_SDK}"
  say "  keystore    ${KEYSTORE} (opens with the passphrase)"

  step "3/4  Build (assembleRelease, signed)"

  # Refuse to clobber an existing build of the same version — see the header.
  mkdir -p "$OUT_DIR"
  local dest="$OUT_DIR/$APK_NAME"
  if [ -f "$dest" ] && [ "$FORCE" != 1 ]; then
    die "$dest already exists.

  A file that keeps its name across builds is exactly what makes a cache serve a
  stale download. Either bump VERSION, or pass --force if you genuinely want to
  replace it." 1
  fi

  # Android refuses an update whose versionCode is not greater than the one already
  # installed, and the one already installed is whichever build this deployment last
  # handed out. Comparing against the newest APK in the output directory catches the
  # case the "already exists" guard above cannot: a *rebuild* under a new version
  # number whose versionCode was not bumped with it.
  local existing_code
  existing_code="$(highest_version_code_in "$OUT_DIR")"
  if [ -n "$existing_code" ] && [ "$VERSION_CODE" -le "$existing_code" ] && [ "$FORCE" != 1 ]; then
    die "versionCode $VERSION_CODE is not greater than $existing_code, already in $OUT_DIR.

  Android will refuse to install this over the build phones already have — it
  reports only 'App not installed'. Bump versionCode in app/build.gradle.kts along
  with VERSION, then build again. (--force skips this check.)" 1
  fi

  local gradle_args=()
  [ -n "$API_URL" ] && gradle_args+=("-PAPI_BASE_URL=$API_URL")

  # The passphrase goes through the environment, not argv: it is read by
  # app/build.gradle.kts and never appears in `ps`. This is the slow step, and
  # its banner and its first line are printed before Gradle starts, so a build
  # that takes minutes looks like work rather than a freeze.
  say "  gradle: assembleRelease (signed) — compile, lint, package"
  (
    cd "$MOBILE_DIR"
    STORE_FILE="$KEYSTORE" \
    STORE_PASSWORD="$PASSPHRASE" \
    KEY_ALIAS="$ALIAS" \
    KEY_PASSWORD="${KEY_PASSWORD:-$PASSPHRASE}" \
      ./gradlew --no-daemon assembleRelease ${gradle_args+"${gradle_args[@]}"}
  ) || die "the Gradle build failed (its output is above).
  On its own:
    cd $MOBILE_DIR && STORE_FILE='$KEYSTORE' STORE_PASSWORD='…' KEY_ALIAS='$ALIAS' ./gradlew assembleRelease" 1

  local built="$MOBILE_DIR/app/build/outputs/apk/release/app-release.apk"
  [ -f "$built" ] || die "no APK at $built — see the Gradle output above" 1

  step "4/4  Verify and publish"

  # Verify the signer. A debug-signed or unsigned build must never be published:
  # it cannot update an existing install, and it hands anyone the ability to
  # replace the app.
  say "  verifying the signature…"
  local certs
  certs="$("$APKSIGNER" verify --print-certs "$built" 2>&1 || true)"
  if printf '%s' "$certs" | grep -qi "CN=Android Debug"; then
    rm -f "$built"
    die "the build came out signed with the Android *debug* key — refusing to publish it.
  Check that signingConfigs.release is applied (key: $KEYSTORE)." 4
  fi
  if ! printf '%s' "$certs" | grep -qi "Signer #1 certificate DN"; then
    rm -f "$built"
    die "the build has no valid signature — refusing to publish it.
  $certs" 4
  fi
  local signer
  signer="$(printf '%s' "$certs" | awk -F': ' '/Signer #1 certificate DN/ {print $2; exit}')"

  cp -f "$built" "$dest"
  local size sha
  size="$(du -h "$dest" | cut -f1)"
  sha="$(sha256sum "$dest" | cut -d' ' -f1)"

  # A sidecar beside the artifact, so the server can report version, versionCode,
  # size, hash and signer without opening a 100 MB file — and without needing the
  # Android toolchain, which it does not have. Best-effort: a build is not worth
  # failing over metadata.
  printf '{\n  "version": "%s",\n  "versionCode": %s,\n  "file": "%s",\n  "size": %s,\n  "sha256": "%s",\n  "signer": "%s",\n  "builtAt": "%s"\n}\n' \
    "$VERSION" "$VERSION_CODE" "$APK_NAME" "$(stat -c '%s' "$dest")" "$sha" "${signer:-}" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    > "$dest.json" 2>/dev/null || warn "could not write $dest.json (the build itself is fine)"

  step "Result"
  say "  file       $dest"
  say "  size       $size"
  say "  sha256     $sha"
  say "  signed by  ${signer:-unknown}"
  say ""
  say "  Your phones can install this over any earlier build signed with the same"
  say "  key. A containerised install serves it at:"
  say "    /apk/${APK_NAME}"
  say "  and Settings → Mobile App offers it as a download once the file is there."
}

case "$MODE" in
  check)         run_check ;;
  init-keystore) run_init_keystore ;;
  compile)       run_compile ;;
  build)         run_build ;;
esac

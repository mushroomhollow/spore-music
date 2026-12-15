#!/usr/bin/env bash
# ─── Spore-Music Android release ────────────────────────────────
# Bumps the version, builds a signed release APK, drops it in the web client's
# public/apk directory so your web server can serve it, rebuilds the client, and
# (optionally) deploys the built client somewhere.
#
# Usage: bash scripts/release.sh <version>
#   version  — REQUIRED. e.g. 0.0.33
#
# Signing: the release build is signed with YOUR key, supplied through the
# environment (see docs/BUILD-APK.md). Nothing is committed by this script
# except the version bump and the APK you built. Type the passphrase rather than
# putting it in the command: a value on the command line is in `ps` and in your
# shell's history.
#
#   read -rsp 'Keystore passphrase: ' STORE_PASSWORD; echo
#   export STORE_FILE=/path/to/release.jks STORE_PASSWORD KEY_ALIAS=spore-music
#   export KEY_PASSWORD="$STORE_PASSWORD"
#   bash scripts/release.sh <version>
#   unset STORE_PASSWORD KEY_PASSWORD
#
# Optional environment:
#   CLIENT_DEPLOY_DIR  copy the rebuilt client here (a directory your web server
#                      serves). Unset = leave it in client/dist.
#   TARGET_BRANCH      branch to push to (default: the current branch)
#   SKIP_PUSH=1        build and commit locally, push nothing
# ═══════════════════════════════════════════════════════════════

set -euo pipefail

VERSION="${1:-}"
if [ -z "$VERSION" ]; then
  echo "Usage: bash scripts/release.sh <version>"
  echo "  e.g.  bash scripts/release.sh 0.0.33"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MOBILE_DIR="$(dirname "$SCRIPT_DIR")"
PROJECT_DIR="$(dirname "$MOBILE_DIR")"        # spore-music/
CLIENT_DIR="$PROJECT_DIR/client"
CLIENT_PUBLIC_DIR="$CLIENT_DIR/public/apk"
BUILD_FILE="$MOBILE_DIR/app/build.gradle.kts"
APK_FILENAME="spore-music-v${VERSION}.apk"

echo "═══════════════════════════════════════════════════"
echo "  Spore-Music Android release v${VERSION}"
echo "═══════════════════════════════════════════════════"

# ── 1. Prerequisites ───────────────────────────────────────
echo ""
echo "── 1. Checking prerequisites ──"

[ -n "${ANDROID_HOME:-}" ] || { echo "  ✗ ANDROID_HOME not set"; exit 1; }
echo "  ✓ ANDROID_HOME=$ANDROID_HOME"

command -v npm >/dev/null 2>&1 || { echo "  ✗ npm not found"; exit 1; }
echo "  ✓ npm $(npm -v)"

[ -n "${STORE_FILE:-}" ] || {
  echo "  ✗ STORE_FILE not set — a release APK is signed with your own key."
  echo "    See docs/BUILD-APK.md (create one with keytool, then export"
  echo "    STORE_FILE / STORE_PASSWORD / KEY_ALIAS / KEY_PASSWORD)."
  exit 1
}
echo "  ✓ signing key: $STORE_FILE"

cd "$MOBILE_DIR"
BRANCH="${TARGET_BRANCH:-$(git rev-parse --abbrev-ref HEAD)}"
echo "  ✓ Branch: $BRANCH"

git diff --quiet --cached && git diff --quiet || { echo "  ✗ Uncommitted changes"; exit 1; }
echo "  ✓ Working tree clean"

# ── 2. Bump the version ────────────────────────────────────
echo ""
echo "── 2. Bumping version to v${VERSION} ──"

CURRENT_CODE=$(grep -oP 'versionCode\s*=\s*\K\d+' "$BUILD_FILE")
NEW_CODE=$((CURRENT_CODE + 1))

sed -i "s/versionCode = $CURRENT_CODE/versionCode = $NEW_CODE/" "$BUILD_FILE"
sed -i "s/versionName = \".*\"/versionName = \"$VERSION\"/" "$BUILD_FILE"
echo "  ✓ build.gradle.kts: versionCode $CURRENT_CODE → $NEW_CODE, versionName → $VERSION"

# ── 3. Build the release APK ───────────────────────────────
echo ""
echo "── 3. Building release APK ──"

./gradlew assembleRelease

APK_SOURCE="$MOBILE_DIR/app/build/outputs/apk/release/app-release.apk"
[ -f "$APK_SOURCE" ] || { echo "  ✗ APK not found"; exit 1; }
APK_SIZE=$(du -h "$APK_SOURCE" | awk '{print $1}')
echo "  ✓ APK built ($APK_SIZE)"

# ── 4. Publish it inside the web client ────────────────────
echo ""
echo "── 4. Copying APK into the web client ──"

mkdir -p "$CLIENT_PUBLIC_DIR"
cp "$APK_SOURCE" "$CLIENT_PUBLIC_DIR/$APK_FILENAME"
echo "  ✓ client/public/apk/$APK_FILENAME"
echo "    (served at /apk/$APK_FILENAME by whatever serves the web client)"

# ── 5. Rebuild the web client ──────────────────────────────
echo ""
echo "── 5. Rebuilding the web client ──"

cd "$CLIENT_DIR"
npm run build
echo "  ✓ client/dist rebuilt"

# ── 6. Optional: copy the build where a web server serves it
if [ -n "${CLIENT_DEPLOY_DIR:-}" ]; then
  echo ""
  echo "── 6. Deploying client/dist ──"
  mkdir -p "$CLIENT_DEPLOY_DIR"
  cp -r "$CLIENT_DIR/dist/." "$CLIENT_DEPLOY_DIR/"
  echo "  ✓ $CLIENT_DEPLOY_DIR updated"
fi

# ── 7. Commit, push, tag ───────────────────────────────────
echo ""
echo "── 7. Committing ──"

cd "$PROJECT_DIR"
git add "$BUILD_FILE"
if [ -f "$CLIENT_PUBLIC_DIR/$APK_FILENAME" ] \
   && ! git check-ignore -q "$CLIENT_PUBLIC_DIR/$APK_FILENAME"; then
  git add "$CLIENT_PUBLIC_DIR/$APK_FILENAME"
else
  echo "  (the APK is gitignored — it stays on disk and in your web root)"
fi
git commit -m "chore: release v${VERSION}"

if [ -z "${SKIP_PUSH:-}" ]; then
  git push origin "$BRANCH"
  echo "  ✓ pushed to $BRANCH"
  git tag "v${VERSION}"
  git push origin "v${VERSION}"
  echo "  ✓ tagged v${VERSION}"
else
  echo "  SKIP_PUSH=1 — nothing was pushed"
fi

echo ""
echo "═══════════════════════════════════════════════════"
echo "  Release v${VERSION} complete"
echo ""
echo "  APK: $APK_FILENAME ($APK_SIZE)"
echo "═══════════════════════════════════════════════════"

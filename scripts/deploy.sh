#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Spore-Music official webapp deploy — backend + frontend + database schema.
#
# Usage:
#   scripts/deploy.sh <version> [git_url]
#
#   <version>  A git tag, v-prefixed tag, or branch to deploy:
#              0.0.26 | v0.0.26 | master
#   [git_url]  Optional override of the repository URL (else $GIT_URL).
#
# What it does:
#   1. Ensures the repository exists at <version> (clone if missing, else
#      git fetch + checkout) — based on the git URL, so anyone hosting their
#      own fork can deploy from it.
#   2. Installs backend dependencies (npm ci, falls back to npm install).
#   3. Applies pending database schema/migrations (server/db/migrate.js).
#   4. Bumps the about table version (scripts/bump-version.js) so
#      /api/about + auth server_version reflect the deployed version.
#   5. Builds the frontend (npm ci + npm run build in client/).
#   6. Copies the built client to CLIENT_DEPLOY_DIR if set (e.g. a dir your
#      web server/nginx serves; e.g. /var/www/spore-music).
#   7. Restarts the backend: systemctl restart $SYSTEMD_SERVICE if set,
#      otherwise kills the process on $PORT and starts `node index.js`
#      detached from the server dir.
#   8. Health-check: GET /api/about on the local port and prints the version.
#
# Environment (all optional):
#   GIT_URL            Repo to pull from (default: this checkout's origin)
#   DEPLOY_DIR         Repo directory to operate on (default: this repo, in place)
#   CLIENT_DEPLOY_DIR  Where to copy client/dist (default: leave in client/dist)
#   SYSTEMD_SERVICE    systemd unit to restart (default: none — process restart)
#   PORT               Port the API listens on (default: 3071)
#   NODE_ENV           development | production (default: development)
#   PG_DATABASE        Target database (default: spore_music_dev)
#   PG_USER/PG_PASSWORD/PG_HOST/PG_PORT  DB connection (defaults match server/config.js)
#   BASELINE=1         Record existing schema as applied WITHOUT running it —
#                      required ONCE for databases set up manually (dev/prod today)
#
# Fresh install vs existing database:
#   Fresh:            just run scripts/deploy.sh <version> (creates schema_migrations
#                     and applies everything).
#   Existing DB:      run once with BASELINE=1, then normal deploys from then on.
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

VERSION="${1:?Usage: deploy.sh <version> [git_url] — e.g. deploy.sh 0.0.26}"
GIT_URL="${2:-${GIT_URL:-https://github.com/mushroomhollow/spore-music.git}}"
BASELINE="${BASELINE:-0}"

# Normalize: "0.0.26" → tag "v0.0.26" (unless it's a branch name like master).
# ls-remote exits 0 even with zero matches, so match on OUTPUT, not exit code.
if [[ "$VERSION" != v* ]] \
  && git ls-remote --tags "$GIT_URL" "refs/tags/v$VERSION" 2>/dev/null | grep -q "refs/tags/v$VERSION"; then
  VERSION="v$VERSION"
fi

echo "═══ Spore-Music deploy: $VERSION from $GIT_URL ═══"

# ── 1. Repository ──────────────────────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if [[ -z "${DEPLOY_DIR:-}" ]]; then
  DEPLOY_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"   # in-place: this repo
fi

if [[ -d "$DEPLOY_DIR/.git" ]]; then
  echo "→ Updating existing repo at $DEPLOY_DIR"
  git -C "$DEPLOY_DIR" fetch origin
  git -C "$DEPLOY_DIR" checkout "$VERSION" 2>/dev/null \
    || git -C "$DEPLOY_DIR" checkout -B "deploy-$VERSION" "origin/$VERSION" 2>/dev/null \
    || { echo "✗ Cannot resolve version $VERSION"; exit 1; }
else
  echo "→ Cloning $GIT_URL into $DEPLOY_DIR"
  git clone "$GIT_URL" "$DEPLOY_DIR"
  git -C "$DEPLOY_DIR" checkout "$VERSION" 2>/dev/null \
    || git -C "$DEPLOY_DIR" checkout -B "deploy-$VERSION" "origin/$VERSION" 2>/dev/null \
    || { echo "✗ Cannot resolve version $VERSION"; exit 1; }
fi
echo "  ✓ at $(git -C "$DEPLOY_DIR" rev-parse --short HEAD) ($(git -C "$DEPLOY_DIR" describe --tags --always 2>/dev/null || true))"

# ── 2. Backend dependencies ────────────────────────────────────────────────
echo "→ Installing backend dependencies"
(cd "$DEPLOY_DIR/server" && (npm ci 2>/dev/null || npm install))

# ── 3. Database schema / migrations ────────────────────────────────────────
echo "→ Applying database schema"
MIGRATE_ARGS=()
if [[ "$BASELINE" == "1" ]]; then MIGRATE_ARGS+=(--baseline); fi
(cd "$DEPLOY_DIR/server" && node db/migrate.js "${MIGRATE_ARGS[@]}")

# ── 4. Bump about version ──────────────────────────────────────────────────
echo "→ Bumping about version to $VERSION"
(cd "$DEPLOY_DIR/server" && node scripts/bump-version.js "${VERSION#v}")

# ── 5. Frontend build ──────────────────────────────────────────────────────
echo "→ Building frontend"
(cd "$DEPLOY_DIR/client" && (npm ci 2>/dev/null || npm install) && npm run build)

# ── 6. Copy client dist ────────────────────────────────────────────────────
if [[ -n "${CLIENT_DEPLOY_DIR:-}" ]]; then
  echo "→ Deploying client dist to $CLIENT_DEPLOY_DIR"
  mkdir -p "$CLIENT_DEPLOY_DIR"
  rm -rf "${CLIENT_DEPLOY_DIR:?}/"*
  cp -r "$DEPLOY_DIR/client/dist/." "$CLIENT_DEPLOY_DIR/"
  echo "  ✓ dist updated"
else
  echo "→ Client built at $DEPLOY_DIR/client/dist (CLIENT_DEPLOY_DIR unset — point your web server at it)"
fi

# ── 7. Restart backend ─────────────────────────────────────────────────────
PORT="${PORT:-3071}"
if [[ -n "${SYSTEMD_SERVICE:-}" ]]; then
  echo "→ Restarting systemd unit $SYSTEMD_SERVICE"
  sudo systemctl restart "$SYSTEMD_SERVICE"
else
  echo "→ Restarting API process on port $PORT"
  OLD_PID="$(ss -tlnp "sport = :$PORT" 2>/dev/null | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)"
  if [[ -n "$OLD_PID" ]]; then
    kill "$OLD_PID"
    for _ in $(seq 1 20); do
      ss -tlnp "sport = :$PORT" 2>/dev/null | grep -q "pid=$OLD_PID" || break
      sleep 0.5
    done
  fi
  (cd "$DEPLOY_DIR/server" && setsid nohup node index.js >> "$DEPLOY_DIR/server/server.log" 2>&1 < /dev/null &)
  echo "  ✓ started (log: $DEPLOY_DIR/server/server.log)"
fi

# ── 8. Health check ────────────────────────────────────────────────────────
echo "→ Health check: GET /api/about on :$PORT"
for _ in $(seq 1 20); do
  if ABOUT="$(curl -sf "http://localhost:$PORT/api/about" 2>/dev/null)"; then
    break
  fi
  sleep 1
done
if [[ -n "${ABOUT:-}" ]]; then
  echo "  ✓ $(echo "$ABOUT" | grep -o '"version":"[^"]*"' | head -1)"
else
  echo "  ⚠ /api/about not responding yet — check the server log."
fi

echo "═══ Deploy complete: $VERSION ═══"

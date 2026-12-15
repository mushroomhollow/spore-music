#!/bin/sh
# Container entrypoint for the API server.
#
#   entrypoint.sh          → fix ownership, wait for Postgres, migrate, serve
#
# Environment (all optional except the PG_* set):
#   PUID / PGID         run the app as this uid:gid (default 1000:1000)
#   DATA_DIR            writable state: session secret, logs (default /data/app)
#   DEFAULT_MUSIC_PATH / AUDIOBOOK_PATH / PODCAST_PATH
#                       library roots inside the container (default /data/*)
#   CHOWN_RECURSIVE     "true" → chown -R the libraries. Slow on a large library;
#                       only needed when the mount belongs to another user
#   SKIP_DB_MIGRATE     "true" → never run the migration step
#   DB_WAIT_TIMEOUT     seconds to wait for Postgres (default 120)
set -eu

PUID="${PUID:-1000}"
PGID="${PGID:-1000}"
DATA_DIR="${DATA_DIR:-/data/app}"
LOG_DIR="${LOG_DIR:-$DATA_DIR/logs}"
DEFAULT_MUSIC_PATH="${DEFAULT_MUSIC_PATH:-/data/music}"
AUDIOBOOK_PATH="${AUDIOBOOK_PATH:-/data/audiobooks}"
PODCAST_PATH="${PODCAST_PATH:-/data/podcasts}"
PG_HOST="${PG_HOST:-db}"
PG_PORT="${PG_PORT:-5432}"
# node -e reads process.env, so these must be exported, not just set.
export PG_HOST PG_PORT

log() { echo "[entrypoint] $*"; }

# ── 1. Ownership of everything the app writes ─────────────────────────
# The server runs as PUID:PGID so files it creates (cover images, written tags,
# the backup dump) belong to the host user who owns the library. Top-level
# directories only — new files inherit from them.
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR" "$LOG_DIR" 2>/dev/null || true
  chown "$PUID:$PGID" "$DATA_DIR" "$LOG_DIR" 2>/dev/null \
    || log "could not chown ${DATA_DIR} — leaving ownership alone"

  for dir in "$DEFAULT_MUSIC_PATH" "$AUDIOBOOK_PATH" "$PODCAST_PATH"; do
    mkdir -p "$dir" 2>/dev/null || true
    if [ "${CHOWN_RECURSIVE:-false}" = "true" ]; then
      log "chown -R ${PUID}:${PGID} ${dir} (this can take a while)"
      chown -R "$PUID:$PGID" "$dir" 2>/dev/null \
        || log "could not chown -R ${dir} — leaving ownership alone"
    else
      # A NAS mount often refuses chown; that is the mount's business, not a
      # reason to refuse to start.
      chown "$PUID:$PGID" "$dir" 2>/dev/null \
        || log "could not chown ${dir} — leaving ownership alone"
    fi
  done

  RUNAS="gosu ${PUID}:${PGID}"
else
  log "running as uid $(id -u); leaving ownership alone"
  RUNAS=""
fi

# ── 2. Wait for Postgres ──────────────────────────────────────────────
# A TCP probe is enough: Postgres does not listen until initdb has finished.
pg_ready() {
  node -e '
    const net = require("net");
    const sock = net.connect({ host: process.env.PG_HOST, port: Number(process.env.PG_PORT) });
    sock.setTimeout(2000);
    sock.on("connect", () => { sock.end(); process.exit(0); });
    sock.on("error", () => process.exit(1));
    sock.on("timeout", () => { sock.destroy(); process.exit(1); });
  ' 2>/dev/null
}

elapsed=0
log "waiting for Postgres at ${PG_HOST}:${PG_PORT}"
until pg_ready; do
  if [ "$elapsed" -ge "${DB_WAIT_TIMEOUT:-120}" ]; then
    echo "[entrypoint] Postgres not reachable after ${elapsed}s" >&2
    exit 1
  fi
  sleep 2
  elapsed=$((elapsed + 2))
done
log "Postgres is up"

# ── 3. Schema ─────────────────────────────────────────────────────────
# Idempotent: schema files are re-applied, migrations are recorded once in
# schema_migrations. A failure here stops the start instead of serving a
# half-migrated database.
if [ "${SKIP_DB_MIGRATE:-false}" != "true" ]; then
  log "applying schema and migrations"
  $RUNAS node db/migrate.js
fi

# ── 4. Serve ──────────────────────────────────────────────────────────
log "starting the server on port ${PORT:-4071}"
exec $RUNAS node index.js

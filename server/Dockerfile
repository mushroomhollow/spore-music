# Spore-Music API server — container image
#
#   docker build -f server/Dockerfile -t spore-music-server .
#
# Build context is the repository root; compose does this for you (see
# docker/compose.yaml). The image runs the migration step, then the API.
FROM postgres:18-bookworm AS pgclient

FROM node:22-slim

# ca-certificates: outbound HTTPS to the metadata APIs.
# libpq5: what the copied pg_dump binary links against. The dump has to come
#   from a client at least as new as the server, and the distro's own
#   postgresql-client is older than the Postgres 18 compose ships.
# tini: signal handling as PID 1. gosu: runs the app as PUID/PGID so files it
#   writes into bind-mounted libraries belong to the host user, not to root.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        tini \
        gosu \
        libpq5 \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=pgclient /usr/lib/postgresql/18/bin/pg_dump /usr/local/bin/pg_dump

# uv — the maintenance scripts are spawned as `uv run python3 <script>`.
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

WORKDIR /app/server

# server/config.js resolves its settings through ../config/load.js, so the
# repository's config/ directory has to be in the image too (the example file
# only — a deployment's own config arrives through the environment).
COPY config /app/config

# The one version number, at the path config/version.js looks for: it resolves
# VERSION as ../VERSION from config/, i.e. /app/VERSION here. Without it the
# file load fails and /api/health and /api/about report 0.0.0 while the UI shows
# the number it was built with — which is exactly the mismatch the version
# display exists to surface for a partial upgrade, so it would fire on every
# healthy deployment and stop meaning anything.
COPY VERSION /app/VERSION

# npm deps (lockfile-pinned)
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev

# python deps (uv lockfile-pinned) — .venv with mutagen, ytmusicapi, requests
#
# --python pins the interpreter, and the pin is the point: requires-python has no
# upper bound, so uv otherwise resolves the newest Python it can find. When that
# gets ahead of the newest psycopg2-binary wheel (wheels stop at cp314 today),
# uv falls back to a source build and fails without pg_config — a build that
# breaks on a date rather than on a change.
COPY server/pyproject.toml server/uv.lock ./
RUN uv sync --frozen --python 3.13

# App source (scripts land next to the .venv; uv run resolves the project by
# walking up from server/scripts).
COPY server/ ./

COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0755 /usr/local/bin/entrypoint.sh

ENV NODE_ENV=production \
    PORT=4071 \
    DATA_DIR=/data/app \
    LOG_DIR=/data/app/logs

EXPOSE 4071

HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4071)+'/api/about').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]

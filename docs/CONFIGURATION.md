# Configuration reference

Three places can hold a setting, in this order of precedence:

1. **An environment variable** (container, systemd unit, shell) — always wins.
2. **This deployment's config file** — `config/spore-music.config.json`, or the
   file `SPORE_MUSIC_CONFIG` points at.
3. **A built-in default** — generic, and never a path or password belonging to
   somebody else's machine.

The file is the friendlier place for most of it, because it is one file and it is
the one `./setup` writes:

```bash
cp config/spore-music.config.example.json config/spore-music.config.json
chmod 600 config/spore-music.config.json
```

It is gitignored, and it holds the database password — keep it like a secret.

```json
{
  "default": {
    "server":   { "port": 4071, "corsOrigin": "", "siteName": "", "trustedProxies": [] },
    "session":  { "secret": "", "expireHours": 72 },
    "database": { "host": "localhost", "port": 5432, "name": "spore_music",
                  "user": "admin", "password": "" },
    "library":  { "musicPath": "/srv/spore-music/library/music",
                  "audiobookPath": "/srv/spore-music/library/audiobooks",
                  "podcastPath": "/srv/spore-music/library/podcasts",
                  "scanBatchSize": 50 },
    "storage":  { "dataDir": "", "logDir": "" },
    "metrics":  { "enabled": false, "url": "", "key": "", "periodSeconds": 60,
                  "includeUsers": false }
  },
  "development": { "server": { "port": 3071 } },
  "production":  {}
}
```

`default` is merged with the section named after `NODE_ENV`, **key by key** — so
`development` only carries the values it changes, and cannot accidentally drop
`database.host` by redefining the `database` section.

## Server

| File key | Env var | Default | Meaning |
|---|---|---|---|
| `server.port` | `PORT` | `4071` (`3071` in development) | Port the API listens on |
| `server.corsOrigin` | `CORS_ORIGIN` | empty | Only for a UI served from another origin. Empty = same-origin, no CORS headers at all |
| `server.siteName` | `SITE_NAME` | empty | What the UI calls this server. Empty = the browser's hostname |
| `server.trustedProxies` | `TRUSTED_PROXIES` | loopback + Cloudflare ranges | Peers whose `X-Real-IP` / `X-Forwarded-For` / `CF-Connecting-IP` are believed. Comma-separated IPs or CIDRs; `*` trusts any peer |

`trustedProxies` is the one setting worth reading twice. The app records client
IPs for devices and the blacklist, so it only believes forwarding headers from a
peer on this list:

- behind nginx on **the same host** → nothing to do (loopback is trusted);
- behind a proxy on **another host** (a container bridge, a LAN box) → add it,
  e.g. `TRUSTED_PROXIES=172.16.0.0/12`, or `*` when that proxy is the only way in;
- **no proxy at all** → leave it alone. Trusting `*` here would let any client
  claim any address.

## Session

| File key | Env var | Default | Meaning |
|---|---|---|---|
| `session.secret` | `SESSION_SECRET` | generated once | Cookie signing key. Unset → one is created in `<dataDir>/session.secret` (mode 600), so restarts do not sign everyone out |
| `session.expireHours` | `SESSION_EXPIRE_HOURS` | `72` | Session lifetime |

## Database

| File key | Env var | Default | Meaning |
|---|---|---|---|
| `database.host` | `PG_HOST` | `localhost` | PostgreSQL host |
| `database.port` | `PG_PORT` | `5432` | PostgreSQL port |
| `database.name` | `PG_DATABASE` | `spore_music` (`spore_music_dev` in development) | Database name |
| `database.user` | `PG_USER` | `admin` | Role |
| `database.password` | `PG_PASSWORD` | empty | **Required.** There is no default password anywhere |

## Libraries

The three roots are defaults, not the final word: once an admin sets a root in
**Settings → Library**, the stored value (`app_settings`) wins for scans, streams,
images and deletes alike. The config file supplies what a fresh install starts
with.

| File key | Env var | Default | Meaning |
|---|---|---|---|
| `library.musicPath` | `DEFAULT_MUSIC_PATH` | `/srv/spore-music/library/music` | Music library root (`Artist/(YYYY) Album/track`) |
| `library.audiobookPath` | `AUDIOBOOK_PATH` | `/srv/spore-music/library/audiobooks` | Audiobook root (`Author/Book/file`) |
| `library.podcastPath` | `PODCAST_PATH` | `/srv/spore-music/library/podcasts` | Podcast root (`Podcast/file`) |
| `library.scanBatchSize` | `SCAN_BATCH_SIZE` | `50` | Files handled per batch in a background scan (1–500) |

## Cover art, and the scan toggles

Cover art has two possible sources, and the order is deliberate:

1. **The folder's own `cover.jpg`**, when it is there. It is used as it is — no
   network call, no write — so a library curated by hand shows its own artwork,
   and a library mounted read-only can show art at all.
2. **The external source** (Deezer for music, Audible for audiobooks and
   podcasts), when a link exists and the folder has no cover of its own.

Artwork already in a folder is not replaced unless you ask for it: the per-library
**Override metadata and cover art** toggle in **Settings → Library** is what lets
the source's artwork replace what is on disk. With that toggle on the scan also
stops treating already-loaded entities as finished, because replacing what is
there is the whole point of it.

The scan says which happened: `N covers fetched` for artwork downloaded from a
source, `N covers from disk` for artwork adopted from the folders.

| Setting (`app_settings`) | Meaning |
|---|---|
| `music_auto_lookup_links`, `audiobooks_*`, `podcasts_*` | Search Deezer / Audible for entities that have no external link yet, and save a confident match |
| `music_override_metadata`, `audiobooks_*`, `podcasts_*` | Let the external source replace stored metadata **and** replace artwork already in the folder |
| `music_scan_new_files_only`, `audiobooks_*`, `podcasts_*` | Import only: existing files are not re-read, existing entities are not refreshed, and no records are removed |

All of them are per library, off by default, and stored in `app_settings` — they
are settings rather than config-file keys, so they are changed in the UI and not
by editing a file.

## Storage

| File key | Env var | Default | Meaning |
|---|---|---|---|
| `storage.dataDir` | `DATA_DIR` | `<repo>/server/data` | Writable state: the generated session secret |
| `storage.logDir` | `LOG_DIR` | `<repo>/server/logs` | Rotating server and python logs (10 MB × 3) |

In a container both point at the `appdata` volume (`/data/app`), so logs and the
session secret survive a recreate.

## First-run setup

A fresh database has no account, so the site shows a setup form instead of the
login screen: enter the token, choose the admin username and password. Nothing
is seeded — there is no default credential to forget or leave in place.

| File key | Env var | Default | Meaning |
|---|---|---|---|
| `setup.token` | `SETUP_TOKEN` | generated | Fixed first-run token. Empty → one is generated once, stored in `app_settings`, printed at boot, and deleted when setup completes |

The token is one-time: `POST /api/setup` refuses with `409` once any user exists,
so it cannot be replayed to add accounts. The browser that ran setup is signed in
through the ordinary device-token flow — its IP is deliberately not whitelisted,
because an IP is not an authorisation.

## Usage reporting

Optional, off by default, and described in full in [`METRICS.md`](METRICS.md).
Nothing is sent unless **all three** of `enabled`, a `url` and a `key` are
present; there is no default console address in the code. The `url` is the
console's ingest endpoint and includes its schema path (`/api/v1/`), and the key
belongs in the deployment's environment rather than a file in the repository.

| File key | Env var | Default | Meaning |
|---|---|---|---|
| `metrics.enabled` | `METRICS_ENABLED` | `false` | Report at all |
| `metrics.url` | `METRICS_URL` | empty | Console endpoint, including `/api/v1/`. Non-`http(s)` values disable reporting |
| `metrics.key` | `METRICS_KEY` | empty | This app's key. Environment only |
| `metrics.periodSeconds` | `METRICS_PERIOD` | `60` | Seconds between reports (clamped to 30–3600) |
| `metrics.includeUsers` | `METRICS_INCLUDE_USERS` | `false` | Add per-user request and view counts. Off means a report names nobody |

Visitor counting reuses `server.trustedProxies`: forwarded headers are believed
only from a peer on that list, so a client cannot invent visits.

## Other

| Env var | Default | Meaning |
|---|---|---|
| `SPORE_MUSIC_CONFIG` | `<repo>/config/spore-music.config.json` | Where the config file lives |
| `NODE_ENV` | `development` | Selects the config-file section, and production defaults |
| `LOG_LEVEL` | `info` | `debug` \| `info` \| `warn` \| `error` |

## Container-only settings

These are read by `docker/compose.yaml` and `docker/entrypoint.sh`, not by the
app:

| Key (in `docker/.env`) | Default | Meaning |
|---|---|---|
| `PG_PASSWORD` | — | Required; compose fails loudly without it |
| `APP_PORT` | `8080` | Published host port (the web container) |
| `MUSIC_PATH`, `AUDIOBOOK_PATH`, `PODCAST_PATH` | `./library/*` | Host paths mounted at `/data/*` |
| `PUID`, `PGID` | `1000:1000` | uid:gid the app runs as |
| `CHOWN_RECURSIVE` | `false` | `true` → `chown -R` the libraries on start (slow, one-off) |
| `SKIP_DB_MIGRATE` | `false` | `true` → never run migrations |
| `DB_WAIT_TIMEOUT` | `120` | Seconds to wait for PostgreSQL |

## The Android app

The app is configured at runtime, not at build time: **Settings → Server URL**
stores the address (and a history of past servers) in the app's own files. A build
can carry a starting address with
`./gradlew assembleRelease -PAPI_BASE_URL=https://music.example.com`; without it
the app starts from a placeholder and you point it at your server. See
[`BUILD-APK.md`](BUILD-APK.md).

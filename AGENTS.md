# Spore-Music — architecture notes

For anyone changing this code — a person or an agent. The README covers what the
app does; this is how it is put together and what a change has to respect.

## Stack

| Part | What it is |
|---|---|
| `server/` | Node 20+ / Express API, PostgreSQL client, the three library scans |
| `client/` | React 19 + Vite + Tailwind v4 single-page app (built to `client/dist`) |
| `spore-music-mobile/` | Native Kotlin + Compose Android app (Media3, Room, Android Auto) |
| `config/` | `load.js` + the example config — the one place settings are resolved |
| `docker/` | compose stack, entrypoint, `.env.example`, and the opt-in APK builder image |
| `deploy/` | generic nginx + systemd templates |
| `docs/` | install, docker, configuration, APK |

Ports: **3070/3071** in development (Vite / API), **4071** for a production API,
**8080** for the container stack's web container. The API never serves the built
client — a web server does that and proxies `/api/` (see `deploy/nginx/site.conf`).

## Configuration

Everything the server needs is resolved in `server/config.js`, which reads
`config/load.js`: environment → `config/spore-music.config.json` → a generic
default. **Do not read `process.env` elsewhere in the server** — a second read
path is how a self-hosted install ends up half-configured. Scripts under
`server/scripts/` and `server/db/` use the same `config` module for the same
reason.

Library roots are the exception that proves the rule: the config supplies the
default, and `server/modules/settings/service.js` exposes `getMusicRoot()`,
`getAudiobookRoot()`, `getPodcastRoot()` as the single read path once an admin has
set a root in Settings → Library. Anything that touches a library path uses those
functions, not `config.*Path`.

## Server layout

```
server/
├── index.js              app wiring: middleware, module mounts, startup
├── config.js             settings (see above)
├── lib/                  logger, client-IP resolution
├── db/
│   ├── schema*.sql       current schema, idempotent, applied first
│   ├── migration-*.sql   historical patches, applied once, recorded
│   ├── migrate.js        the runner (also `--baseline`)
│   └── pool.js           pg pool
└── modules/
    ├── auth/             sessions, device tokens, access codes, IP blacklist
    ├── setup/            first-run: the one-time token and the first admin
    ├── users/            admin user management
    ├── settings/         per-user preferences + global app_settings
    ├── access-codes/     code issuing and redemption
    ├── library/          artists/albums/tracks, scans, streaming, images
    ├── audiobooks/       books, authors, series
    ├── podcasts/         shows and episodes
    ├── playlists/
    ├── themes/           per-user themes, incl. custom 8-slot themes
    └── about/            version handshake (`/api/about`)
```

`auth`, `users`, `settings` and `access-codes` are deliberately portable: each is
self-contained and is meant to be copyable into another project. Keep that true —
no cross-module imports other than `db/pool`, `config` and `lib/*`.

## List ordering

List endpoints take the order as parameters, because the lists are paginated and a
client that sorts its own page sorts a page, not the library:

- `GET /api/artists?sort=name|releases|plays|random&filter=all|has_audio|no_audio`
- `GET /api/artists/queue?sort=…&filter=…&shuffle=1` — every playable track in the
  artist order, capped at 5000
- `GET /api/tracks?shuffle=1`, `GET /api/playlists/:id?shuffle=1` — order by `random()`

`plays` reads `user_play_history.play_count`, which is per user and counts track plays;
`releases` uses the artist's newest album `year`, the only date an album stores.
`no_audio` is a claim about files: an artist can hold albums and track rows whose
`relative_path` is null, and none of that can be played.

## Data model worth knowing

- **The folder is the entity's identity.** Artists, albums, authors, books and
  podcasts are keyed by their directory, so two folders with the same name are two
  entities and an external lookup can never merge them. Paths stored in the
  database are relative to the library root.
- **`app_settings`** holds admin-wide values (the three roots, scan toggles,
  batch size). `user_settings` holds per-user preferences; its `music_path` is a
  legacy per-user override and is normally empty.
- **External links** live in per-entity tables (`artist_external_ids`,
  `album_external_ids`, …) with a `source` column (`Deezer` / `Audible`).
- **Scans never move or delete media.** Writes are limited to `cover.jpg` and,
  when *Override metadata* is on, tags inside the audio files (via
  `uv run write-tags.py`). Art is a two-source decision: a `cover.jpg` already in
  the folder is adopted as that entity's cover with no write at all
  (`adoptExistingCover`), and it is replaced by the external source only when that
  same override toggle is on. Keep both halves — adopting is what lets a
  read-only library show artwork, and the toggle is the only thing allowed to
  overwrite art somebody curated by hand.

## Schema changes

Add a new `db/migration-<what>.sql`; never edit a schema or migration file that
has already been released — `schema_migrations` records what ran, so an edited
file silently does nothing on an existing install. Fresh installs get the current
`schema*.sql` first, then any migrations the schema does not already cover.

## Client conventions

- One component per page (`src/pages/`), shared tiles/lists in
  `src/modules/library/` — reuse `MediaTile` and `MediaListRow` rather than
  writing a per-page variant.
- Repeated Tailwind belongs in the shared `sm-*` classes in `src/styles/index.css`.
  The app has a light theme and `.theme-dark` overrides; **every new control needs
  a dark-mode check**, and the `sm-*` classes already carry theirs.
- API access goes through `src/api/client.js` (`baseURL: '/api'`, device headers).
  Never hardcode an absolute URL in the client.
- Tab-like screens live in their own file; the app loads per-tab, not per-row.
- **Order is decided by the server.** Every "Shuffle Play" asks for it —
  `GET /api/tracks?shuffle=1`, `GET /api/playlists/:id?shuffle=1` — and plays the
  order it receives. Clients never permute a list themselves: when both ends
  randomise, the result is a queue of alphabetical neighbours that looks random
  and is not, and nobody can tell which layer to fix. The single exception is the
  mobile *Downloads/Local* shuffle, which reorders files already on the device
  because it has to work with no server reachable.

## Security notes

- Client addresses come from `resolveClientIp()` (`lib/net.js`) — forwarding
  headers are only believed from `config.trustedProxies`. Never trust
  `X-Forwarded-For` directly.
- **An IP is never an authorisation.** The address is recorded for the admin view
  and can be blacklisted; access is decided by the device token the server issued
  (and the access code that authorised that device). Do not reintroduce an
  "IP is known → show the password form" tier: it is inherited by everything
  behind one NAT and forged by a forwarding header.
- Sessions are cookie-based (`device_token`), stored hashed in `sessions`; access
  codes are bcrypt hashes. The cookie's `Secure` flag follows the request
  (`isSecureRequest`), not `NODE_ENV`: a browser discards a `Secure` cookie handed
  to it over plain HTTP, which turns a legitimate plain-HTTP install into a
  console that signs in and then refuses every data route. Do not put it back
  behind `NODE_ENV`.
- A fresh database has **no account at all**: the first admin is created with a
  one-time setup token (env → config → generated and logged, deleted on success,
  `server/modules/setup`). Never reintroduce a seeder.
- Secrets live in the config file (mode 600), the environment, or
  `<dataDir>/session.secret` — never in the repository. The same goes for the
  Android signing key: `spore-music-mobile/android-keystore.jks` is gitignored and
  `.dockerignore` keeps it out of every image.

## Android playback and artwork

Android Auto, the media notification and the lock screen draw album art from the
session's `MediaMetadata` and from nothing else. They also cannot fetch it: the image
endpoint needs this app's session cookie. So the app resolves covers itself —
`player/Artwork.kt` reads the `cover.jpg` beside a downloaded file, or downloads the
server image once and caches it under `filesDir/artwork` — and attaches it as
`artworkData` on the item that is playing. Two rules follow:

- Art is never written into the media tree, and never read from the file's own
  embedded picture: the library can be read-only, and one source of art (the folder's
  `cover.jpg`) is what keeps the app, the web UI and the car showing the same image.
- `artworkData` is embedded in the session metadata, which rides a binder
  transaction: downscale before attaching (512 px, JPEG) or a queue of full-size
  covers throws `TransactionTooLargeException`.

## Android builds

There are two paths to the same signed APK, and they must stay interchangeable:
`spore-music-mobile/scripts/build-apk.sh` on a machine with a JDK and the SDK, and
`docker/Dockerfile.builder` behind the compose `build` profile for a machine with
neither. The image's Android platform is pinned to the project's `compileSdk`
(35) while build-tools follows the Android Gradle Plugin (35.0.0) — install a
build-tools that "matches" the compile SDK and Gradle stops finding the component
it asks for. A build lands in `client/public/apk/spore-music-v<version>.apk`, which
the web container serves at `/apk/`; nothing is published upstream, because only
the key that signed an install can update it.

## Working rules

- Ask before structural decisions; the plan is the source of truth.
- One change per fix. No unrelated cleanup in the same commit.
- Match the existing shape: if a component or helper already exists, extend it.

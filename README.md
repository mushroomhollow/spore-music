# Spore-Music

A self-hosted music, audiobook and podcast library for your own hardware. Web
player, Android app, and Android Auto — no streaming service, no account with
anybody else, no telemetry.

Released into the public domain (see [LICENSE](LICENSE)): use it, fork it, sell
it, rebrand it — no attribution required, no warranty.

## What it does

- **Three libraries** from ordinary folders on disk: music (artist → album → tracks),
  audiobooks (author → book), podcasts (show → episodes)
- **Web player** with queue, playlists, per-user themes (including a dark mode)
- **Android app**, including offline downloads and Android Auto transport controls
- **Multi-user** — per-user sessions, access codes for new devices, an IP blacklist
- **Metadata** — folders are the identity; Deezer (music) and Audible (audiobooks,
  podcasts) links fill in covers and tags when you ask them to

## Components

| Component | Default port | What it is |
|---|---|---|
| `server` | 4071 | Express API, auth, the library scans |
| `client` | built to `client/dist` | React 19 + Vite single-page app, served by your web server |
| `spore-music-mobile` | — | Native Android app (Kotlin, Compose) |
| PostgreSQL | 5432 | All metadata: users, artists, albums, tracks, sessions |

One deployment config file — `config/spore-music.config.json` — drives the whole
install; see [Configuration](#configuration).

## Requirements

- **Node.js 20.19 or newer** (22 LTS recommended)
- **PostgreSQL 14 or newer**, with a database and role of its own
- A directory for each library, readable by the service user (a NAS mount is fine)
- Optional: `uv` — needed only for writing tags back into audio files
- Optional: nginx (or any reverse proxy) for HTTPS and a hostname

[`docs/INSTALL.md`](docs/INSTALL.md) has the full list, the database setup, systemd
units and upgrades.

## Docker (fastest)

App + web UI + PostgreSQL in one stack, one published port, nothing else on the host:

```bash
./setup                     # from this checkout; choose "Containers"
# or by hand:
cd docker
cp .env.example .env        # set PG_PASSWORD
docker compose up -d --build
```

Then open `http://<host>:8080`. Full guide, including a Proxmox VM or LXC:
[docs/DOCKER.md](docs/DOCKER.md).

To build the Android app without installing a JDK or the Android SDK on any
machine — ask for the passphrase on the host, then
`docker compose --profile build run --rm -T builder build` (`-T` keeps docker from
taking your terminal over; with no terminal in the container the passphrase has
to be typed first) — then download it from Settings → Mobile App; see
[docs/BUILD-APK.md](docs/BUILD-APK.md) §3.1.

## Quick start (without Docker)

```bash
# 1. Dependencies
(cd server && npm ci --omit=dev)
(cd client && npm ci)

# 2. A database and a role for it (as a postgres superuser)
sudo -u postgres psql -c "CREATE ROLE spore_music LOGIN PASSWORD 'choose-a-strong-password';"
sudo -u postgres psql -c "CREATE DATABASE spore_music OWNER spore_music;"

# 3. This deployment's settings
cp config/spore-music.config.example.json config/spore-music.config.json
$EDITOR config/spore-music.config.json     # database password, library roots, port

# 4. Schema (idempotent — also records what it applied)
(cd server && npm run db:migrate)

# 5. Build the web app and start the API
(cd client && npm run build)
(cd server && npm start)
```

Serve `client/dist` with your web server and proxy `/api/` to the API —
[`deploy/nginx/site.conf`](deploy/nginx/site.conf) is the shape that works.

The server prints a **one-time setup token** at startup. Open the site, enter
it, and create your admin account there — nothing is seeded, so there is no
default password anywhere.

## Configuration

One file, read by the server and its scripts: **`config/spore-music.config.json`**
(gitignored). Copy the example and edit it:

```bash
cp config/spore-music.config.example.json config/spore-music.config.json
```

It has a `default` section plus optional per-environment overrides
(`development`, `production`) selected by `NODE_ENV`, merged key by key:

```json
{
  "default": {
    "server":   { "port": 4071 },
    "database": { "name": "spore_music", "user": "spore_music" },
    "library":  { "musicPath": "/srv/spore-music/library/music" }
  },
  "development": {
    "server":   { "port": 3071 },
    "database": { "name": "spore_music_dev" }
  }
}
```

Every value can also come from an environment variable, which wins over the
file — see [`.env.example`](.env.example) and
[`docs/CONFIGURATION.md`](docs/CONFIGURATION.md) for the full table. Point at a
different file with `SPORE_MUSIC_CONFIG=/path/to/config.json`.

> Any of the three library roots can also be changed at runtime in **Settings →
> Library**, and that stored value wins over the config file for scans, streams
> and covers alike.

## Library folder structure

The three scans expect this layout under each library's path, and skip anything
that does not match it. The filesystem is the source of truth: the scan catalogs
what is on disk and drops records for folders that no longer hold media. It never
moves, renames or deletes your files — the only writes are `cover.jpg` and, when
*Override metadata* is on, the embedded tags.

### Music — `Music/<Artist>/<(YYYY) Album>/<track>`

```
Music/
├── Deftones/
│   ├── (2016) Gore/
│   │   ├── 01 - Prayers _ Triangles.flac
│   │   └── 02 - Hearts _ Wires.flac
│   └── (2010) Diamond Eyes/
│       └── 01 - Diamond Eyes.flac
└── 3TEETH/
    └── (2019) METAWAR/
        └── 01 - Affluenza.mp3
```

- **Level 1** = artist, **level 2** = album. Audio files may sit at any depth
  under the album folder (disc subfolders are fine).
- The folder is the entity's identity: two folders are two albums even with the
  same name, so `(2001) Terra Incognita` and `(2009) Terra Incognita` both exist.
  A name from an external source never merges two folders.
- Files directly in the music root or directly in an artist folder are skipped.
- Recognised: `.flac .mp3 .m4a .m4b .aac .ogg .oga .opus .wav`.

### Audiobooks — `Audiobooks/<Author>/<Book>/<file>`

```
Audiobooks/
├── Adrian Tchaikovsky/
│   ├── Alien Clay/Alien Clay.m4b
│   └── Bear Head/Bear Head.m4b
└── Andy Weir/
    └── Project Hail Mary/Project Hail Mary.m4b
```

- **Level 1** = author, **level 2** = book, flat under the author (never nested
  by series).

### Podcasts — `Podcasts/<Podcast>/<file>`

```
Podcasts/
├── Lex Fridman Podcast/
│   ├── 001 - Introduction.mp3
│   └── 002 - Episode Two.mp3
└── The WAN Show/
    └── WAN Show - 2024-01-05.mp3
```

- **Level 1** = podcast; every audio file directly inside it is an episode.
- An `Unsorted/` directory is ignored.

## Scans

All scanning lives in **Settings → Library**, which runs three independent scans —
**Scan Music**, **Scan Audiobooks**, **Scan Podcasts**. Each library has its own
root and its own toggles:

| Toggle | Effect |
|---|---|
| Auto-lookup missing external links | The scan searches Deezer (music) / Audible (audiobooks, podcasts) for entities with no link yet and saves a confident match. Off = existing links only. |
| Override metadata in files | The scan writes metadata from those links into the audio files, replacing what is there. Off = audio files are never modified. |

Scans run server-side and keep going if you close the browser. Progress is shown
in the UI; nothing is queued per page.

## External links

Each artist, album, author, book and podcast can carry one external link, edited
with the same `+ Add Link` control on every page:

- **Music** — Deezer (artist page, album page)
- **Audiobooks** — Audible (author page, product page)
- **Podcasts** — Audible (podcast product page)

## Backups

The files are the irreplaceable part. The database is derived from them — a scan
rebuilds the metadata from the folders — so back up the three library folders with
whatever already backs up your storage.

The app keeps no copy of its own database: a job that runs inside the request path
and cannot succeed on a read-only library is worse than no job. If you want a dump
as well (it carries playlists and play history), take it yourself, outside the app:

```sh
# bare install
pg_dump -h 127.0.0.1 -U spore_music -Fc spore_music > spore-music-$(date +%F).dump

# container stack
docker compose exec -T db pg_dump -U admin -Fc spore_music > spore-music-$(date +%F).dump
```

More: [docs/INSTALL.md](docs/INSTALL.md) §10, [docs/DOCKER.md](docs/DOCKER.md) §8.

## Who can get in

Three layers, in order: the IP blacklist → an access code → a login. A new
browser or phone needs an access code (Settings → Users & Access) before it sees
a password form; after that it keeps a device token and opens straight to your
library. Signing out ends the session but keeps the device.

The IP address is **not** part of that decision: it is recorded for the admin
view and can be blacklisted, nothing more. An address is not a credential —
everything behind one NAT shares it, a phone loses it when it roams, and a
spoofed forwarding header forges it. What authorises a device is the token the
server issued to it.

## Android app

The app is in `spore-music-mobile`. It asks for this server's address on first
launch (Settings → Server URL), so it can talk to a LAN address, a Tailscale IP
or a public hostname without rebuilding.

**No APK is published with the source.** Build and sign your own —
[`docs/BUILD-APK.md`](docs/BUILD-APK.md). The key you create is the only one that
can ever update the app you install, which is exactly why it belongs to you and
not to whoever runs this repository.

## Notes on exposure

- Put it behind HTTPS for anything beyond a trusted LAN.
- Don't port-forward the API directly; terminate TLS at a proxy and forward to
  `127.0.0.1` (the API trusts `X-Real-IP` / `X-Forwarded-For` only from loopback
  and Cloudflare — `TRUSTED_PROXIES` when your proxy is elsewhere).
- The first admin is created through a one-time setup token printed at startup
  (`SETUP_TOKEN` or `setup.token` pins it). Nothing is seeded, and the token
  stops working the moment setup completes.

## Documentation

- [docs/INSTALL.md](docs/INSTALL.md) — install, systemd, nginx, upgrades, troubleshooting
- [docs/DOCKER.md](docs/DOCKER.md) — containers, reverse proxy, Proxmox (LXC or VM)
- [docs/CONFIGURATION.md](docs/CONFIGURATION.md) — every setting and env var
- [docs/BUILD-APK.md](docs/BUILD-APK.md) — building and signing the Android app
- [AGENTS.md](AGENTS.md) — architecture notes for developers

## License

[The Unlicense](LICENSE) — public domain.

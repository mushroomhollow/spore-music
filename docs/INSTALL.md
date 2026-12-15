# Installing Spore-Music on a new server

The long form of the README quick start. It assumes a Linux host and is written
so a person or an automated agent can follow it top to bottom.

> **Prefer containers?** Use [`DOCKER.md`](DOCKER.md) instead — one
> `docker compose up` replaces most of the steps below, and it is the shorter
> path on Proxmox.

Paths below use `/opt/spore-music` for the checkout and `/srv/spore-music/library`
for the libraries. Substitute your own; nothing is hard-coded.

---

## 0. Quick path

From a checkout of the repository:

```bash
./setup
```

It asks a handful of questions — where your libraries live, which port, the
database details — then does the install for the shape it detects (containers, or
this host directly) and tells you which single file to edit afterwards:

| Install shape | The file you edit afterwards |
|---|---|
| Containers | `docker/.env` (compose reads it, and passes it into the containers) |
| Direct on this host | `config/spore-music.config.json` |

Everything below is that same install performed by hand.

---

## 1. Prerequisites

One Node process, one PostgreSQL database, and folders on disk. No cloud service,
no message broker, no object store.

| Package | Version | Why | Check |
|---|---|---|---|
| Node.js | **20.19 or newer** (22 LTS recommended) | runs the API and builds the web app | `node --version` |
| npm | 10+ (ships with Node) | installs dependencies | `npm --version` |
| PostgreSQL | **14 or newer** | all metadata | `psql --version` |
| git | any | to clone, and to upgrade later | `git --version` |
| uv | optional | writes metadata back into audio files (`Override metadata`) | `uv --version` |

**Debian / Ubuntu**

```bash
sudo apt install nodejs npm postgresql git
# uv, only if you want the metadata-writing feature:
curl -LsSf https://astral.sh/uv/install.sh | sh
```

Distro `nodejs` is often too old — if `node --version` reports below 20.19, use
[NodeSource](https://github.com/nodesource/distributions) or nvm.

**Arch**

```bash
sudo pacman -S nodejs npm postgresql git
sudo -u postgres initdb -D /var/lib/postgres/data   # pacman does not do this
sudo systemctl enable --now postgresql
```

**Fedora**

```bash
sudo dnf install nodejs npm postgresql-server git
sudo postgresql-setup --initdb
sudo systemctl enable --now postgresql
```

### 1.1 A service user and directories

Nothing should run as root. The API reads the checkout and writes into each
library, so both belong to one unprivileged user:

```bash
sudo useradd --system --create-home --shell /usr/sbin/nologin spore-music
sudo mkdir -p /opt/spore-music /srv/spore-music/library/{music,audiobooks,podcasts}
sudo chown -R spore-music:spore-music /opt/spore-music /srv/spore-music
```

- `/srv/spore-music/library/*` — the libraries, **writable** by `spore-music`
  (the scan writes `cover.jpg`, and tags when you ask it to). A mounted NAS share
  is fine, but it must be mounted before the service starts.
- `/opt/spore-music` — the checkout: read at runtime, written during upgrades.

### 1.2 Disk

The music library is read in place; the app stores no copy of your audio. The
database grows slowly (a few hundred bytes per track). Tag writing rewrites the
audio file in place.

### 1.3 Ports

| Port | Service | Exposure |
|---|---|---|
| 8080 (docker) or 4071 (bare) | web UI / API | LAN, or behind a TLS proxy |
| 5432 | PostgreSQL | localhost only |

## 2. Database

```bash
sudo -u postgres psql -c "CREATE ROLE spore_music LOGIN PASSWORD 'replace-with-a-strong-password';"
sudo -u postgres psql -c "CREATE DATABASE spore_music OWNER spore_music;"
```

The app creates its own tables and never touches anything outside that database.
The role needs no superuser rights, only ownership of its database. Verify the
TCP path works before going further:

```bash
PGPASSWORD='replace-with-a-strong-password' \
  psql -h 127.0.0.1 -U spore_music -d spore_music -c 'select 1'
```

If that fails with `peer authentication failed`, `pg_hba.conf` is using peer auth
for local TCP; add `host all all 127.0.0.1/32 scram-sha-256`.

## 3. Checkout and dependencies

```bash
sudo -u spore-music git clone https://github.com/mushroomhollow/spore-music.git /opt/spore-music

# everything from here to §7 runs as the service user, which owns the checkout
# (the account has a nologin shell, so start a shell explicitly)
sudo -u spore-music bash
cd /opt/spore-music

(cd server && npm ci --omit=dev)
(cd client && npm ci)
```

`npm ci` installs exactly what the committed lockfiles pin — use it rather than
`npm install`, which can drift. The client needs its dev dependencies because
Vite builds the bundle; the server does not.

`spore-music-mobile` is only needed if you intend to build the Android app.

## 4. Configuration

One file configures every part of the server:

```bash
cp config/spore-music.config.example.json config/spore-music.config.json
chmod 600 config/spore-music.config.json     # it holds the database password
$EDITOR config/spore-music.config.json
```

```json
{
  "default": {
    "server":   { "port": 4071, "corsOrigin": "", "siteName": "" },
    "session":  { "secret": "", "expireHours": 72 },
    "database": { "host": "localhost", "port": 5432, "name": "spore_music",
                  "user": "spore_music", "password": "the-password-from-§2" },
    "library":  { "musicPath": "/srv/spore-music/library/music",
                  "audiobookPath": "/srv/spore-music/library/audiobooks",
                  "podcastPath": "/srv/spore-music/library/podcasts" }
  }
}
```

- `session.secret` — leave it empty and one is generated once, kept in
  `server/data/session.secret` (mode 600). Set it explicitly if you would rather
  hold every secret in one place.
- `server.corsOrigin` — **only** needed if the UI is served from a different
  origin. The shapes documented here are same-origin, so leave it empty.
- `server.siteName` — what the UI calls this server. Empty uses the browser's
  hostname, which is the right default for a fork.

Every value can be overridden by an environment variable; that is often more
convenient with systemd or containers. [`CONFIGURATION.md`](CONFIGURATION.md)
lists them all. `SPORE_MUSIC_CONFIG` points at a config file somewhere else.

> The three library roots can also be set at runtime in **Settings → Library**.
> That stored value wins over the config file, for scans, streams and covers
> alike — the config file supplies the default until an admin chooses.

## 5. Schema

```bash
cd server && npm run db:migrate && cd ..
```

This applies `db/schema*.sql` and then any `db/migration-*.sql` not yet applied,
recording each in `schema_migrations`. It creates **no account at all** — the
first admin is created through the setup token (§7).

`npm run db:baseline` records the existing files as applied without running them
— only for a database that was built by hand before migrations existed.

## 6. Build the web app

```bash
cd client && npm run build && cd ..
```

Output lands in `client/dist/`. This server process does **not** serve it: point
nginx (or any web server) at the directory and proxy `/api/` to the API. See §8.

## 7. First run

Still in the `spore-music` shell:

```bash
cd server && npm start
```

It prints the port, environment, database and library roots, then serves. Check
it:

```bash
curl -s localhost:4071/api/about
```

Now serve `client/dist` with nginx (§8) and open the site. A fresh database has
no account, so the page shows the **first-run setup** form: enter the token the
server printed at startup and choose your admin username and password there.

## 8. Run as services (systemd)

`deploy/systemd/spore-music.service` is a ready unit:

```bash
sudo cp deploy/systemd/spore-music.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now spore-music
```

Settings that should not sit in a world-readable file — chiefly the database
password — go in `/etc/spore-music/spore-music.env` (root-owned, mode 600). The
unit already points at it; the leading `-` in `EnvironmentFile=-` means a missing
file is not an error:

```bash
sudo mkdir -p /etc/spore-music
sudo tee /etc/spore-music/spore-music.env >/dev/null <<'EOF'
PG_PASSWORD=the-password-from-§2
EOF
sudo chmod 600 /etc/spore-music/spore-music.env
```

Adjust `User=`, `WorkingDirectory=` and `ExecStart=` in the unit if your paths or
`node` location differ (`command -v node`).

### nginx

`deploy/nginx/site.conf` is the same-origin shape: static `client/dist` on `/`,
`/api/` proxied to `127.0.0.1:4071`, buffering off so seeking does not stutter.
Copy it, change `server_name` and the `root`, and use it as-is.

Terminate TLS at that proxy. The API trusts `X-Real-IP` / `X-Forwarded-For` from
loopback (and Cloudflare) by default; if your proxy is on another host, list it in
`server.trustedProxies` / `TRUSTED_PROXIES` — otherwise every client looks like
the proxy's address.

## 9. Upgrading

Re-running `./setup` from the checkout is the supported path: it reads the
existing config and offers those values as the defaults, so keeping them is a
matter of pressing Enter — including the database password, which it will not
rotate unless you ask.

By hand, as the service user:

```bash
sudo -u spore-music bash
cd /opt/spore-music
git pull
(cd server && npm ci --omit=dev && npm run db:migrate)
(cd client && npm ci && npm run build)
exit
sudo systemctl restart spore-music
curl -s localhost:4071/api/about     # confirm it answers
```

> Migrations are applied by `npm run db:migrate` — not by restarting the service.
> Each one belongs to the release that shipped it and runs once.

## 10. Backups

Two things hold state, and only one of them is irreplaceable:

1. **the three library folders** — the audio files, their tags and `cover.jpg`.
   Back these up; nothing rebuilds them.
2. **the PostgreSQL database** — artists, albums, tracks, covers, users, access
   history, playlists, play history. A scan rebuilds the metadata from the files;
   playlists and play history are the only parts it cannot.

The app does not back itself up. Take the dump yourself, on a schedule you own:

```bash
# metadata (as a user that can read the database)
pg_dump -h 127.0.0.1 -U spore_music -Fc spore_music > spore-music-$(date +%F).dump

# libraries
rsync -a /srv/spore-music/library/ /backup/spore-music-library/
```

## 11. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `password authentication failed for user "spore_music"` | Wrong password in the config file, or `pg_hba.conf` uses `peer` for local sockets |
| The site asks for a setup token and you did not keep it | It is in the server log from startup. If that is gone, set `SETUP_TOKEN` (config or environment) and restart — setup is only offered while no account exists |
| API starts but every request is 500 | The database is unreachable — check `PG_HOST`/`PG_PORT` and that migrations ran |
| Login works but every request is `403 Access Denied` | Your IP was blacklisted after repeated bad access codes: `UPDATE ip_addresses SET blacklisted=false WHERE ip='…'` |
| A new browser only offers "Enter an access code" | Expected — each device needs one (Settings → Users & Access) |
| Everyone appears as the proxy's address | The proxy is not in `trustedProxies` (loopback is trusted by default) |
| Covers 404 after changing a library root in Settings | The scan has to run again for that library |
| `Override metadata` does nothing | `uv` is not installed, or the file is read-only for the service user |
| Scans find nothing | Folder shape: see the structure section in the README — level 1/2 directories are the identity |
| Client shows an empty page | `client/dist` is stale or the web server's `root` is wrong; rebuild (§6) |

## 12. Android

See [`BUILD-APK.md`](BUILD-APK.md). The app has no compiled-in server address; it
asks for one on first launch.

# Running Spore-Music in containers

The whole stack — API, web UI, PostgreSQL — in three containers with one
published port. Nothing beyond Docker has to be installed on the host, which also
makes this the shortest path on Proxmox (§7).

```
web      (nginx + built client)  →  published port, e.g. 8080
  └── /api/  ──────────────►  server (Node)  ──►  db (PostgreSQL 18)
                                 └── bind-mounted libraries, appdata volume
```

Only the web container is published. The API is reachable exclusively through
that proxy, which is why the stack sets `TRUSTED_PROXIES=*` inside the server
container: the proxy is the only route in, and trusting its `X-Real-IP` is what
makes per-device IPs real. Do not publish the API port as well.

---

## 1. Quick start

```bash
cd docker
cp .env.example .env         # set PG_PASSWORD (there is no default)
docker compose up -d --build
docker compose logs -f server
```

Then open `http://<host>:8080` and enter the setup token printed by the server:

```bash
docker compose logs server | grep -i 'setup token'
```

The site shows the first-run setup form — there is no seeded account and no
default password. Set `SETUP_TOKEN` in `docker/.env` if you would rather choose
the token than read it out of the log.

Building your own Android app needs the `build` profile, which is opt-in and
never part of a plain `up`:

```bash
docker compose --profile build run --rm -T builder --init-keystore   # once
docker compose --profile build run --rm -T builder build
```

`-T` is deliberate: without it `docker compose run` allocates a pseudo-TTY,
which takes your terminal over and swallows output that is being piped. With no
terminal in the container, the passphrase is typed on the host first:

```bash
read -rsp 'Keystore passphrase: ' STORE_PASSWORD; echo   # before either command
export STORE_PASSWORD                                     # compose reads its environment
unset STORE_PASSWORD                                      # after it
```

The APK is written into `client/public/apk/` and served at `/apk/…` straight
away, with no image rebuild — see [BUILD-APK.md](BUILD-APK.md) §3.1.

`./setup` in the repository root does the same thing and writes `docker/.env` for
you (mode 600, with a generated password).

## 2. What is in `docker/.env`

That file is the only configuration for a container install — `docker/.env.example`
documents every key.

| Key | Meaning |
|---|---|
| `PG_PASSWORD` | Database password. **Required**: compose refuses to start without it |
| `PG_DATABASE`, `PG_USER` | Database name and role (defaults `spore_music` / `admin`) |
| `APP_PORT` | Host port for the web container (default `8080`) |
| `MUSIC_PATH`, `AUDIOBOOK_PATH`, `PODCAST_PATH` | Host paths mounted at `/data/music`, `/data/audiobooks`, `/data/podcasts` |
| `PUID`, `PGID` | The uid:gid the app runs as, so files it writes belong to you (default `1000:1000`) |
| `SESSION_SECRET` | Optional; otherwise generated once into the `appdata` volume |
| `SITE_NAME` | What the UI calls this server (empty = the browser's hostname) |

Inside the container the paths are fixed (`/data/...`), so the database never
stores a host path — move the libraries on the host, change `MUSIC_PATH`, and
nothing else has to know.

## 3. Volumes

| Volume | Holds | Why it must persist |
|---|---|---|
| `pgdata` | PostgreSQL data | all metadata |
| `appdata` (at `/data/app`) | generated session secret, rotating logs | a recreate would otherwise sign everyone out and lose the logs |
| the three binds | your libraries | the media itself, plus `cover.jpg` and any tag writes |

Bind mounts are owned by `PUID:PGID` after the container's entrypoint fixes the
top-level directory. If the library belongs to another user, set
`CHOWN_RECURSIVE=true` **once** in `docker/.env` (slow on a large library).

### 3.1 Read-only libraries

A library mounted read-only is a supported shape, not a degraded one — it is what
you get when the media lives on a NAS and the app lives somewhere else, and inside
an unprivileged container it is the only shape that does not need the mount itself
to be privileged. Scanning, playback, streaming, playlists and cover art all work.

What it costs:

- **`Override metadata`** (Settings → Library) cannot write tags back, so leave it
  off; a metadata pass on a read-only library never settles.
- **Deleting from the app** fails — remove files on the storage side.
- **Cover art** works for whatever the folders already hold: the scan adopts a
  `cover.jpg` with no write at all. A cover it fetches from Deezer or Audible is
  written into the folder as `cover.jpg`, which read-only media cannot take — so
  adoption is the path that works, and on a curated library it is the common one.

Nothing the app writes for itself belongs in the library: the session secret and
logs live in `appdata`, and a database dump is yours to take (§8).

## 4. Everyday commands

```bash
cd docker
docker compose ps
docker compose logs -f server
docker compose down                  # stop (volumes and libraries stay)
docker compose up -d                 # start again
docker compose up -d --build         # after an upgrade: rebuild the images
docker compose exec db psql -U admin -d spore_music   # a shell in the database
```

Schema migrations run automatically on every start of the server container
(idempotent, recorded in `schema_migrations`). Set `SKIP_DB_MIGRATE=true` to opt
out — e.g. when you restore a database that is already current.

## 5. Putting it behind a TLS proxy

Terminate TLS in front of the web container and forward to `8080` (or whatever
`APP_PORT` is). Two things matter:

- forward the client address (`proxy_set_header X-Real-IP $remote_addr;`) — the
  API reads it to track devices and the blacklist;
- keep the published port on the LAN or loopback; there is no reason for it to be
  the only thing between the internet and the API.

```nginx
server {
    listen 443 ssl http2;
    server_name music.example.com;
    # ... ssl_certificate / ssl_certificate_key ...

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;          # audio streaming
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }
}
```

## 6. Upgrading

```bash
cd /opt/spore-music
git pull
cd docker && docker compose up -d --build
```

The server image migrates the database on start. Back up first (§8).

## 7. Proxmox (LXC or VM)

Either shape works. A container (LXC) is lighter; a VM is the simpler answer when
you want storage passthrough options you can tune freely.

### 7.1 LXC (unprivileged, recommended)

Docker needs one feature an LXC does not enable by default. On the **Proxmox
host**, as root:

```bash
# Debian 12/13 template as the base
pct create 120 local:vztmpl/debian-13-standard_13.1-2_amd64.tar.zst \
  --hostname spore-music --memory 2048 --cores 2 --rootfs local-lvm:16 \
  --net0 name=eth0,bridge=vmbr0,ip=dhcp --unprivileged 1 \
  --features nesting=1

pct start 120
pct enter 120
```

`nesting=1` is what Docker needs: it gives the container a usable cgroup tree.
`keyctl=1` is **not** required for this stack — Docker runs with `nesting=1`
alone. Add it only if your own container hits a keyring error (`Operation not
permitted` from `keyctl`), which is usually another workload's problem rather
than this one's.

Inside the container:

```bash
apt update && apt install -y curl git
curl -fsSL https://get.docker.com | sh
# node is not needed: the build happens inside the images
git clone https://github.com/mushroomhollow/spore-music.git /opt/spore-music
cd /opt/spore-music && ./setup      # choose "Containers"
```

Then open `http://<container-ip>:8080`.

Notes for an unprivileged LXC:

- The app runs as **PUID:PGID**. Find the container's mapped ids with `cat
  /etc/subuid`; a bind mount from the Proxmox host will show up owned by an
  offset id unless you map it (`pct set 120 --mp0 …`, `lxc.idmap`, or simply
  `chown` inside the container). Set `PUID`/`PGID` in `docker/.env` to the ids
  `stat` reports **inside** the container for your library.
- Point the libraries at a mount rather than at the container's root disk if the
  media lives on the NAS. In an unprivileged container the mount is made on the
  **Proxmox host** and bound into the container:

  ```bash
  # on the host, as root. 101000 is 100000 + the container's uid 1000 — the id
  # an unprivileged container sees as its own — so the app reads and writes the
  # files as itself rather than as root.
  mount -t cifs //nas/Music /mnt/music \
    -o credentials=/root/.music.cred,ro,uid=101000,gid=101000,vers=3.0
  pct set 120 -mp0 /mnt/music,mp=/srv/spore-music/library/music,ro=1
  # repeat with -mp1 and -mp2 for audiobooks and podcasts
  ```

  Then point `docker/.env` at what the **container** sees:
  `MUSIC_PATH=/srv/spore-music/library/music`, and the same for the other two.

  A CIFS mount created *inside* an unprivileged container cannot work, and no
  feature flag changes that: `cifs` does not set `FS_USERNS_MOUNT`, so the kernel
  refuses it from any namespace other than the initial one, and `mount=cifs` on
  `pct set --features` applies to privileged containers only. The failure is a
  bare `mount error(1): Operation not permitted` that names neither the flag nor
  the rule — so it is easy to end up blaming the NAS, the credentials and the
  Samba config in turn while everything else is fine (§9).

### 7.2 VM

A small Debian VM is the least surprising environment for Docker:

```bash
qm create 121 --name spore-music --memory 2048 --cores 2 \
  --net0 virtio,bridge=vmbr0 --scsi0 local-lvm:16 --ide2 local-lvm:iso/debian-13.iso \
  --boot order=scsi0 --ostype l26
```

Install Debian, then follow §1 (Docker + `./setup`). Libraries can be an NFS/CIFS
mount from the NAS or a second virtual disk.

### 7.3 Disk space

The libraries are read in place — the stack does not copy audio. Budget for the
database (small), the two volumes (a few hundred MB with logs), and the images
(~500 MB). Keep the library on storage you already back up.

## 8. Backups

Two things matter, exactly as for a bare install:

```bash
# metadata
docker compose exec -T db pg_dump -U admin -Fc spore_music > spore-music-$(date +%F).dump
# libraries (host paths from docker/.env)
rsync -a /srv/spore-music/library/ /backup/spore-music-library/
```

The `pgdata` volume is a live database directory — copying it while the stack
runs gives you a torn backup. Use `pg_dump` (above), or stop the stack first.

## 9. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `PG_PASSWORD ... is required` on `up` | `docker/.env` is missing the password (compose fails loudly on purpose) |
| `server` restarts in a loop | `docker compose logs server` — usually the database password or an unmounted library |
| Everything shows the same client IP | Something other than the bundled web container is reaching the API; check you did not publish `4071` |
| Files in the library are owned by root | `PUID`/`PGID` do not match the library's owner; fix `docker/.env` and `docker compose up -d` again |
| `/api/health` returns 502 | The server container is not up yet — the first start applies migrations; watch `docker compose logs -f server` |
| Docker will not start in an LXC | `nesting=1` is missing from the container's features (`pct set 120 --features nesting=1`, then restart it) |
| `keyctl: Operation not permitted` in an LXC | Add `keyctl=1` to the container's features — this stack does not need it otherwise |
| `mount error(1): Operation not permitted` mounting a NAS share in an LXC | The mount is being attempted inside an unprivileged container, where CIFS cannot work at all — `mount=cifs` only applies to privileged containers. Mount on the Proxmox host and bind it in; §7.1 has the idmapped form (this error and the `keyctl` one look alike and have opposite fixes) |
| `BuildKit is enabled but the buildx component is missing` | The CLI is there, the plugin is not: build with `DOCKER_BUILDKIT=0 docker compose up -d --build` — the Dockerfile works on the classic builder too |
| `no such service: builder` | The builder is behind a profile: every command that names it needs `--profile build` (`docker compose --profile build run --rm -T builder build`) |
| `The SDK directory is not writable` in the builder | The image's Android platform disagrees with the project's `compileSdk`, so Gradle tries to install the right one. Rebuild with `--build-arg ANDROID_PLATFORM=android-<compileSdk>`. Note this is *not* a licence problem, despite what the message looks like |
| Signed in, but Users, Access Codes, Artists and Albums are all empty and Settings → Library is blank | The session cookie was never stored. Since 0.0.33 the cookie's `Secure` flag follows the request, so this means the request looked like plain HTTP: whatever terminates TLS in front must pass `X-Forwarded-Proto: https`. The bundled nginx preserves it (and the plain-HTTP case works, which is why this is no longer expected on the documented first-run path) |
| Settings → Mobile App still shows the build commands after a successful build | It offers an APK for the version the server reports, at `client/public/apk/spore-music-v<version>.apk`. Confirm the filename's version matches, then reload — the check is a request to `/apk/…`, so a page loaded before the build needs refreshing |

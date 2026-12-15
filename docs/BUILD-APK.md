# Building (and signing) the Android app

`spore-music-mobile` is a native Kotlin/Compose app — not a WebView wrapper. It
talks to your server over HTTP(S), and it is told which server at runtime.

There is no prebuilt APK to download, on purpose: an Android app can only be
updated by the key that signed it. If somebody else's key signed the APK you
installed, only they can update it — and only they can push an update to your
phone. So you create the key, and you sign the app.

Two ways to build, both producing the same signed APK:

- **on this machine** (§1–§3) — a JDK and the Android SDK on the host
- **in the container** (§3.1) — nothing installed on the host at all

---

## 1. What you need

| Tool | Version | Notes |
|---|---|---|
| JDK | 17 or newer (21 recommended) | `sudo apt install openjdk-21-jdk` |
| Android SDK | platform 35 + build-tools 35.0.0 | Android Studio, or the command-line tools |
| `ANDROID_HOME` | — | must be set: `export ANDROID_HOME=$HOME/Android/Sdk` |

Check `spore-music-mobile/local.properties` (`cp local.properties.template
local.properties`) if your SDK lives somewhere unusual.

**Or install nothing:** §3.1 builds the same APK inside the builder container,
which carries the JDK and the SDK. Skip to §2 to create the key, then to §3.1.

## 2. Create a signing key (once)

```bash
keytool -genkeypair -v \
  -keystore spore-music-mobile/android-keystore.jks \
  -alias spore-music \
  -keyalg RSA -keysize 4096 -validity 10000
```

You will be asked for a password and a name. **Keep this file and that password**:
without them you cannot update an app you have already installed, and nobody can
recover them for you. Do not commit it (the repository gitignores `*.jks` and
`*.keystore`, and `.dockerignore` keeps it out of every image as well).

`scripts/build-apk.sh --init-keystore` does the same thing with the same
defaults, and works from inside the builder container too — useful when the host
has no `keytool` at all.

## 3. Build

Before a build, `./scripts/build-apk.sh --compile` compiles the release variant without
touching the signing key — no keystore, no passphrase, no phone. Every Kotlin error in the
tree is reported in one pass, so it is the cheapest way to answer "does this tree build?"
and the right first step after a pull.

The release build reads the key from the environment — nothing is stored in the
repository:

```bash
cd spore-music-mobile
export ANDROID_HOME=$HOME/Android/Sdk
export STORE_FILE=$HOME/spore-music-release.jks
export STORE_PASSWORD='the keystore password'
export KEY_ALIAS=spore-music
export KEY_PASSWORD='the key password'

./gradlew assembleRelease
```

Output: `app/build/outputs/apk/release/app-release.apk`.

The same values work as Gradle properties (`-PstoreFile=… -PstorePassword=…`), if
you prefer that for a CI run. With no key configured, `assembleRelease` fails with
a message saying so rather than producing an unsigned or debug-signed APK.

**Point it at your server** (optional — the app asks at first launch):

```bash
./gradlew assembleRelease -PAPI_BASE_URL=https://music.example.com
```

Debug builds use `http://localhost:3071` unless told otherwise:

```bash
./gradlew assembleDebug -PAPI_BASE_URL=http://your-server.lan:3071
```

### 3.1 Build in the container (nothing installed on the host)

The stack ships a builder image with a JDK and the Android SDK. It is behind a
compose **profile**, so `docker compose up` never pulls it and the running stack
is unaffected — the two app images stay Node-only.

```bash
cd docker
docker compose --profile build build builder                  # ~2–3 GB, once
docker compose --profile build run --rm builder --check       # is it ready?
docker compose --profile build run --rm builder --init-keystore   # once
STORE_PASSWORD='…' docker compose --profile build run --rm builder build
```

What that gives you:

- **Nothing to install.** No JDK, no SDK, no `ANDROID_HOME`, no Gradle on the
  host. `--check` says what the image found, and prints the command for whatever
  is missing.
- **The key stays with the deployment.** The repository is bind-mounted into the
  container, so the key you create is a file in your checkout
  (`spore-music-mobile/android-keystore.jks`, gitignored) rather than something
  that lives on whichever machine happened to have a toolchain.
- **The APK is served immediately.** A successful build is written to
  `client/public/apk/spore-music-v<version>.apk`, which the web container mounts
  and serves at `/apk/…`. No image rebuild, no copy step — and Settings → **Mobile
  App** offers it as a download as soon as the file is there.
- **It runs as `PUID:PGID`** from `docker/.env` (default `1000:1000`), so the
  artifacts belong to you and not to root.

The image's versions are build arguments. If you bump the project's `compileSdk`,
pass the matching platform:

```bash
docker compose --profile build build --build-arg ANDROID_PLATFORM=android-36 builder
```

Build-tools deliberately does **not** follow the compile SDK. It is whatever the
Android Gradle Plugin asks for — AGP 8.7.3 wants `35.0.0` while the project
compiles against API 35 — and installing a "matching" build-tools removes the
component Gradle actually needs. `scripts/build-apk.sh --check` reads the compile
SDK from `app/build.gradle.kts` and checks for exactly the right pair.

The APK's filename carries the version (`spore-music-v<version>.apk`), from the
repository's `VERSION`. That is not cosmetic: a filename that changes with the
version makes every release a new URL, so a cache cannot serve the previous build
after an upgrade.

### 3.2 On the server host: keep the key out of the checkout

The shape a real deployment takes — app in a container, host managed elsewhere — puts
the signing key somewhere the repository is not, and that is the shape to prefer:

```
/opt/spore-music           the checkout (owned by PUID)
/opt/spore-music-keys/     the key, mode 700, owned by PUID
docker/.env                KEYS_DIR, STORE_FILE, KEY_ALIAS, STORE_PASSWORD
```

**1. Point the builder at that directory** — `docker/.env` next to `compose.yaml`:

```sh
KEYS_DIR=/opt/spore-music-keys
STORE_FILE=/keys/spore-music.p12      # the path *inside* the container
KEY_ALIAS=spore-music
# STORE_PASSWORD=…                    # omit it and the build prompts instead
PUID=1000
PGID=1000
```

`/keys` is mounted from `KEYS_DIR`; `STORE_FILE` is where the container sees it. Those
two are the only places the key appears.

**2. Create the key once.** It is written into the mounted directory — outside the
checkout — because `STORE_FILE` points there:

```sh
cd /opt/spore-music/docker
docker compose --profile build run --rm builder --init-keystore
```

**3. Build.** The signed APK lands in the checkout at `client/public/apk/`, which the web
container already serves at `/apk/`. No restart, no web image rebuild:

```sh
docker compose --profile build run --rm builder build
```

**4. Hand it out.** Settings → Mobile App lists what this deployment has actually built,
newest first — version, size, and the earlier builds still on the server — and links
straight at the file. It reads `GET /api/apk`, which reports the directory the web
container serves, so the panel cannot offer a build that is not there and cannot hide
one that is.

**Why not simply keep the key in the checkout** — it is gitignored, so it would not be
committed, but the tree is exactly what gets rsynced between directories during a
deploy and copied around by tooling. A directory of its own with mode 700 removes the
question. The mounts are read-write because step 2 writes there; leaving them read-only
afterwards is fine and nothing else needs to write.

**Keep that directory in your backups.** An Android app can only be updated by the key
that signed it: lose the key and every phone has to uninstall and reinstall. `--check`
prints the certificate's SHA-256, and so does every build, so two hosts can be compared
without moving the key anywhere:

```sh
docker compose --profile build run --rm builder --check
```

**First build takes a while, later ones much less.** The builder keeps Gradle's cache in
a named volume (`gradle-cache`), so the several hundred megabytes of Gradle, AGP and the
dependency graph are downloaded once per host rather than once per build. Named volumes
are safe to delete (`docker volume rm <project>_gradle-cache`); the next build refetches.

## 4. Install it

```bash
adb install -r app/build/outputs/apk/release/app-release.apk
```

Or copy the file to the phone and open it (allow "install unknown apps" for your
file manager). On a containerised install you can simply download it from
`http://<host>:8080` → Settings → **Mobile App**.

On first launch the app asks for the server's address, and keeps it in
`Settings → Server URL` along with a history of servers you have used.

The app records the server version it talks to, so after a server upgrade it
notices that the version changed.

## 5. Semi-automated release

`scripts/release.sh` does a whole run — bump, build, copy into the web client,
rebuild the client, commit, tag, push:

```bash
cd spore-music-mobile
STORE_FILE=~/spore-music-release.jks STORE_PASSWORD=… KEY_ALIAS=… KEY_PASSWORD=… \
  bash scripts/release.sh 0.0.33
```

Optional environment: `CLIENT_DEPLOY_DIR=/srv/spore-music/web` (copy the rebuilt
client somewhere your web server serves), `TARGET_BRANCH`, `SKIP_PUSH=1`.

The APK lands in `client/public/apk/spore-music-v<version>.apk`, which is
gitignored — it is a build artifact. A containerised install mounts that
directory into the web container, so the file is downloadable at once and
Settings → **Mobile App** shows it. On a source install, serve
`client/public/apk` alongside `client/dist` (the Vite build copies `client/public/`
into the bundle for you).

## 6. Android Auto

The app ships a `MediaBrowserService` with transport controls only — play/pause,
next/previous. There is no browse tree in the car UI. Phones need the Android Auto
app; a head unit in developer mode can load the debug build directly.

## 7. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `SDK location not found` | `ANDROID_HOME` unset, or `local.properties` missing |
| `assembleRelease` fails: signing key | `STORE_FILE` / `STORE_PASSWORD` / `KEY_ALIAS` / `KEY_PASSWORD` not exported |
| `INSTALL_FAILED_UPDATE_INCOMPATIBLE` | The installed app was signed with a different key — uninstall it first (you will lose offline downloads) |
| App opens but nothing loads | Server URL wrong, or the phone cannot reach the host (check `http://<host>:<port>/api/health` in the phone's browser) |
| Cleartext HTTP fails | Android blocks plain HTTP outside a debuggable build; use HTTPS, or a build with a network-security config that allows your LAN host |
| Wrong version on the phone after a server upgrade | The UI comes from the server; the version is read at authentication — sign out and in again |
| `The SDK directory is not writable` (in the container) | Gradle is trying to install a component the image does not have — which means the image's platform and the project's `compileSdk` disagree. Rebuild the builder with `--build-arg ANDROID_PLATFORM=android-<your compileSdk>` |
| Gradle asks for build-tools it cannot find | Its version follows the Android Gradle Plugin, not `compileSdk`. Rebuild the builder with `--build-arg ANDROID_BUILD_TOOLS=<what Gradle asked for>` rather than "matching" the compile SDK |
| `Could not determine the dependencies of task ':app:lintVitalReportRelease'` / `The SDK directory is not writable` for **build-tools 34.0.0** | One build needs *two* build-tools versions: the AGP's compilation version (35.0.0 here) and the one its lint pins (34.0.0). The builder image installs both — rebuild it (`docker compose --profile build build builder`). On a host SDK: `sdkmanager "build-tools;34.0.0"` |
| `cannot write the signing key` / `cannot write the APK` | The checkout belongs to another uid. Run as its owner, or set `PUID`/`PGID` in `docker/.env` to that uid |
| Build succeeded but Settings → Mobile App still shows the commands | The server lists what it finds in `client/public/apk` via `GET /api/apk`. If the list is empty, the file is not where the web container serves from — check that directory, then reload |

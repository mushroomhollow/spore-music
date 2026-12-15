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
repository. `scripts/build-apk.sh build` asks for the passphrase itself, without
echoing it, and checks that it opens the key before it spends minutes compiling:

```bash
cd spore-music-mobile
export ANDROID_HOME=$HOME/Android/Sdk
export STORE_FILE=$HOME/spore-music-release.jks
export KEY_ALIAS=spore-music

./scripts/build-apk.sh build
```

If you would rather drive Gradle directly, type the passphrase rather than
putting it on the command line — the command line is readable in `ps` and it is
kept in your shell's history:

```bash
read -rsp 'Keystore passphrase: ' STORE_PASSWORD; echo
export STORE_PASSWORD KEY_PASSWORD="$STORE_PASSWORD"
./gradlew assembleRelease
unset STORE_PASSWORD KEY_PASSWORD
```

Output: `app/build/outputs/apk/release/app-release.apk`.

The same values work as Gradle properties (`-PstoreFile=… -PstorePassword=…`), if
you prefer that for a CI run — but a property is an argument, so prefer the
environment for the password even there. With no key configured,
`assembleRelease` fails with a message saying so rather than producing an
unsigned or debug-signed APK.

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

**What you type, in order.** All of it runs from the deployment's `docker`
directory, because that is where the compose project lives:

```sh
cd /opt/spore-music/docker

# 1. once per host — the builder image with the JDK and SDK (~2–3 GB)
docker compose --profile build build builder

# 2. is it ready? java, SDK, build-tools, the lint component, the Gradle wrapper
docker compose --profile build run --rm -T builder --check

# 3. once — create this deployment's signing key (skip if it already has one)
read -rsp 'New keystore passphrase: ' STORE_PASSWORD; echo
export STORE_PASSWORD
docker compose --profile build run --rm -T builder --init-keystore
unset STORE_PASSWORD

# 4. every release — build, sign, verify, publish
read -rsp 'Keystore passphrase: ' STORE_PASSWORD; echo
export STORE_PASSWORD
docker compose --profile build run --rm -T builder build
unset STORE_PASSWORD
```

`read -rsp` asks once, on the host, without echoing what you type and without
putting it in your shell history. `export` is part of the sequence, not
decoration: compose substitutes `${STORE_PASSWORD:-}` from the environment of
the `docker compose` process, so a value set by `read` alone never reaches it —
the container gets an empty string and `build` stops with the same message that
told you to type it. `unset` takes it back out of the environment when the
command returns.

**If step 1 fails, nothing below it can run.** The image build — no disk for
the 2–3 GB, a registry or proxy that will not serve the base images, an
architecture the image does not cover — happens before anything that compiles
the app. Step 4 then cannot start at all, and the error you are reading belongs
to the image build, not to the APK: no key and no Gradle have been involved yet.

**What you see.** Docker prints a couple of lines as it creates the container,
then the script prints a banner before each piece of work — the banner is
there first, never after the fact:

```
=== 1/4  Signing key
  version <version> (versionCode <code>) · spore-music-v<version>.apk
=== 2/4  Toolchain
  java        /usr/lib/jvm/…/bin/java  openjdk version "21.0.5" …
  android sdk /opt/android-sdk
  keystore    /keys/spore-music.p12 (opens with the passphrase)
=== 3/4  Build (assembleRelease, signed)
  gradle: assembleRelease (signed) — compile, lint, package
<Gradle output — minutes on the first build, much less afterwards>
=== 4/4  Verify and publish
  verifying the signature…
=== Result
  file       /repo/client/public/apk/spore-music-v<version>.apk
  size       12M
  sha256     <hash>
  signed by  CN=…
```

**How long it takes.** The image in step 1 is a ~2–3 GB pull; on a slow link
that alone can outlast a build. The build itself is several minutes with a warm
`gradle-cache` volume and longer the first time, when Gradle downloads its
distribution, the Android Gradle Plugin, Kotlin and the project's dependencies —
roughly five to fifteen minutes on a normal connection, more on a slow one.
Gradle prints a line as it reaches each task (`> Task :app:…`) and download
lines as they run, so output that keeps arriving is progress; the `3/4 Build`
banner and its `gradle: assembleRelease` line are printed before Gradle starts
and stay at the top of it. Quiet stretches are normal — a download or the lint
pass can print nothing for a minute — but a first build that shows no new line
for several minutes is usually the network, not the compiler.

| Step | What happens in it |
|---|---|
| 1/4 Signing key | finds the key, checks the passphrase opens it. It runs **before** the toolchain probe, so a mistyped passphrase costs a second rather than a whole build. |
| 2/4 Toolchain | finds java, keytool, the SDK, build-tools, the compile platform and apksigner, and prints the three lines above. |
| 3/4 Build | Gradle compiles, lints and packages. On a first build this is where the dependency download happens; the `gradle-cache` volume makes every later build skip it. |
| 4/4 Verify and publish | `apksigner` checks the signer, refuses a debug-signed or unsigned build, copies the APK into `client/public/apk/`, and writes the sidecar the Settings panel reads. |
| Result | file, size, sha256 and signer. The container's web server serves it immediately at `/apk/<file>`. |

**Why `-T`.** `docker compose run` allocates a pseudo-TTY by default, and an
allocated TTY makes the container's streams belong to docker rather than to
your shell: output that you pipe through a filter can arrive nowhere, and a
prompt inside the container cannot be driven from outside it. That is what a
"frozen" build looks like. `-T` disables the allocation, which is also why the
passphrase is asked for on the host and passed in the environment — with no TTY
in the container there is nothing there to ask through, and the script says
exactly that instead of waiting. If you do run the command without `-T`, run it
on its own: do not pipe it, do not redirect it, do not background it.

**The passphrase.** It is typed once, with echo off, and is never echoed, never
written by the script to a file or a log, and never passed as an argument to any
command: inside the container `build-apk.sh` gives it to `keytool` through the
environment (`-storepass:env`) and to Gradle the same way, so it does not appear
in `ps`. While the container runs it is part of that container's environment —
that is the cost of passing it in — and `--rm` plus the `unset` remove it with
the container.

`bash spore-music-mobile/scripts/test-build-apk.sh` asserts these properties
without a toolchain, a key or a network (it takes a second, and CI can run it on
every change): a build with no passphrase and no terminal must stop with exit 4
and the explanation, never wait.

What that arrangement gives you:

- **Nothing to install.** No JDK, no SDK, no `ANDROID_HOME`, no Gradle on the
  host. `--check` says what the image found, and prints the command for whatever
  is missing.
- **The key stays with the deployment.** The repository is bind-mounted into the
  container, so the key is a file the deployment owns
  (see §3.2 for putting it outside the checkout) rather than something that
  lives on whichever machine happened to have a toolchain.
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
# No STORE_PASSWORD here: a passphrase in a file is a passphrase on disk. Export
# it for the length of one command instead (step 3).
PUID=1000
PGID=1000
```

`/keys` is mounted from `KEYS_DIR`; `STORE_FILE` is where the container sees it. Those
two are the only places the key appears.

**2. Create the key once.** It is written into the mounted directory — outside the
checkout — because `STORE_FILE` points there. The passphrase is typed on the host
first: with `-T` the container has no terminal to ask on:

```sh
cd /opt/spore-music/docker
read -rsp 'New keystore passphrase: ' STORE_PASSWORD; echo
export STORE_PASSWORD
docker compose --profile build run --rm -T builder --init-keystore
unset STORE_PASSWORD
```

**3. Build.** The signed APK lands in the checkout at `client/public/apk/`, which the web
container already serves at `/apk/`. No restart, no web image rebuild:

```sh
read -rsp 'Keystore passphrase: ' STORE_PASSWORD; echo
export STORE_PASSWORD
docker compose --profile build run --rm -T builder build
unset STORE_PASSWORD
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
docker compose --profile build run --rm -T builder --check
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
read -rsp 'Keystore passphrase: ' STORE_PASSWORD; echo
export STORE_FILE=~/spore-music-release.jks KEY_ALIAS=spore-music
export STORE_PASSWORD KEY_PASSWORD="$STORE_PASSWORD"
bash scripts/release.sh <version>
unset STORE_PASSWORD KEY_PASSWORD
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
| `no keystore passphrase, and this build was started without a terminal` (exit 4) | Nothing ran and nothing is waiting — this is the failure the script was given so a build cannot hang. Supply `STORE_PASSWORD` in the environment, or run it at a terminal. In the container, `-T` leaves no terminal, so the prompt belongs on the host (§3.1) |
| `the keystore at … did not open with that passphrase` (exit 4) | The passphrase is wrong, or the key has no such alias. It is checked in the first second of the build, so nothing was compiled; nothing was published |
| A containerised build prints nothing and looks frozen | It was started without `-T`, so `docker compose run` gave the container a pseudo-TTY and the output went into it instead of your shell. `Ctrl-C`, then use the sequence in §3.1 — `-T`, passphrase asked on the host — and never pipe, redirect or background the command without `-T` |
| Build succeeded but Settings → Mobile App still shows the commands | The server lists what it finds in `client/public/apk` via `GET /api/apk`. If the list is empty, the file is not where the web container serves from — check that directory, then reload |

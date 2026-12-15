# Changelog

## [0.0.61] — 2026-12-15

### Fixed

- **The `export` was still missing from seven more blocks that print the
  sequence.** 0.0.60 fixed the three sites that had been reported and its note
  said "three documents". The same omission is in §3.2 of `docs/BUILD-APK.md`
  (both the key-creation and the build block — the arrangement the docs
  recommend for a managed host), in `docs/DOCKER.md`, in `build-apk.sh`'s own
  header and `--help` examples, and in the two hints a build prints from inside
  the container when it finds no key or exits `--check`. Every one of them now
  exports `STORE_PASSWORD` between the prompt and the run, so every recipe the
  project prints is in the same order.

### Notes

- No server file, Kotlin, resource or asset changed. `versionCode` is 63.

## [0.0.60] — 2026-12-15

### Fixed

- **The runbook printed the sequence that fails, in three places.** §3.1 of
  `docs/BUILD-APK.md` (both prompt blocks), the comment above the `builder`
  service in `docker/compose.yaml`, and the "What you type" block in
  `releases/0.0.58.md` showed `read -rsp` → `docker compose run` → `unset`
  without `export STORE_PASSWORD`. Compose substitutes `${STORE_PASSWORD:-}`
  from its own environment, so the container received an empty string and the
  build stopped with the message that had just asked for the passphrase. All
  three export it now; §3.1 says why, so the line is not dropped when the
  sequence is retyped.

### Docs

- §3.1 says that a failed builder-image build is the image's failure, not the
  APK's: step 4 cannot start until step 1 succeeds.
- §3.1 gives a build's rough duration and what mid-build progress looks like —
  Gradle prints a task line as it reaches each one, so arriving output is work
  rather than noise.

### Notes

- No server file, Kotlin, resource or asset changed. `versionCode` is 62, so
  the next APK you build installs over 61.

## [0.0.59] — 2026-12-15

### Fixed

- **The fail-fast message printed a command that cannot prompt.** A build with no
  terminal stopped correctly — exit 4, in the first second — and then offered
  `./scripts/build-apk.sh build` as the way to be asked. That is the host form of
  the command, printed to an operator whose build was started by `docker compose
  run -T`, where nothing inside the container has a terminal to ask on: following
  it lands in the same failure with the same message. The message now prints the
  host sequence in full, in the order it has to be typed — prompt, `export`, the
  `-T builder build` run, `unset`.
- **The `export` was missing, so the passphrase could not reach the container
  even when it was typed.** Compose substitutes `${STORE_PASSWORD:-}` from the
  process environment, and a variable set by `read` alone is not part of it —
  `docker compose` passed an empty string and the build stopped in the same place
  saying the same thing. The sequence exports the value before the run; the test
  asserts that line and where it sits.
- **The message no longer differs by environment.** It branched on
  `/.dockerenv`, so one of the two branches was always the wrong advice, and
  which one an operator saw depended on where the build ran rather than on what
  they needed. One text, one sequence, host or container.

### Tests

- **`test-build-apk.sh` now passes on a bare clone.** The `-T builder`
  assertion could only pass inside a container, because the host branch never
  carried that command — which is exactly the defect it was written to catch,
  reported against the wrong cause. It also checks the recipe in the source:
  read → export → run → unset, in that order, with no environment branch, since
  neither the order nor the other branch is visible in one run's output.
- The throwaway keystore the test has always created is now documented as
  deliberate: `build` only tests that the file exists before reaching the
  passphrase, so no real key, JDK or SDK is involved and a fresh clone runs it.

### Notes

- No server file changed. `versionCode` is 61, so the next APK you build installs
  over the one on your phone.

## [0.0.58] — 2026-12-15

### Fixed

- **`build-apk.sh` asks for the signing passphrase itself now, before it builds
  anything.** A signing key needs a passphrase only its owner knows, so a build
  that cannot ask for one needs a wrapper outside the repository to prompt and
  pass it in — a second copy of the build logic that then has to be kept in step
  with this one, and that is where a build was left showing nothing at all. The
  prompt is in the script: silent (`stty -echo` under a trap, so Ctrl-C cannot
  leave a terminal muted), printed before the toolchain probe, and followed by a
  `keytool` check that the passphrase really opens the key — so a mistyped one
  fails in a second instead of after a Gradle build.
- **A build with no terminal stops instead of waiting.** `--check`, `--compile`
  and `--json` never ask for a passphrase. `build` without `STORE_PASSWORD` and
  without a TTY exits 4 immediately, naming both ways to supply it, instead of
  blocking on input that cannot arrive — which from the outside is
  indistinguishable from a hang.
- **Every step prints its banner before the work it names**, numbered 1/4 to 4/4.
  A first build spends minutes inside Gradle, and output with no heading over it
  is what "frozen" looks like.
- **The passphrase is never an argument.** `keytool` receives it through the
  environment (`-storepass:env`, JDK 9 or newer) and Gradle already read it from
  the environment, so it no longer appears in `ps` — and the documented commands
  no longer put it in shell history either.

### Added

- **`spore-music-mobile/scripts/test-build-apk.sh`** — about a second, no JDK,
  no SDK, no keystore, no network. It asserts the fail-fast behaviour above, that
  a passphrase in the environment gets past the prompt, and that `--help` carries
  the exact container command. It is what CI can run on every change.
- **`docs/BUILD-APK.md` §3.1 is a runbook in the order an operator does it**: the
  commands, what each step prints, why `-T`, and what happens to the passphrase.

### Notes

- The container flow documents `docker compose run --rm -T`. Without `-T`,
  compose allocates a pseudo-TTY: it takes the terminal over and piped output can
  go nowhere. With `-T` the container has no terminal, so the passphrase is typed
  on the host before the container starts.
- No server file changed. `versionCode` is 60, for the next build.

## [0.0.57] — 2026-12-15

### Fixed

- **The Android `versionCode` moves with the version, as every release does.**
  0.0.56 bumped `VERSION` but left `versionCode` at 58, so the APK rebuild that
  release asks for would have been refused by `build-apk.sh` (it refuses a
  `versionCode` that is not greater than the newest APK already published, and
  Android would answer such an install with "App not installed"). `versionCode`
  is now 59. No server file differs between 0.0.56 and 0.0.57.

### Notes

- Take **0.0.57** rather than 0.0.56 for any install that builds its own APK.
  Both tags exist and 0.0.56 is otherwise identical; this is the corrective
  bump, not a second feature.

## [0.0.56] — 2026-12-15

### Added

- **Usage reporting to an admin console, off by default.** Counting middleware on
  the API, one timer, one `POST` per minute to a console you configure. Reports
  carry requests, response-code classes, bytes, distinct visitors, busiest API
  endpoints and the app version; reporting stays off and sends nothing unless
  `METRICS_ENABLED`, `METRICS_URL` and `METRICS_KEY` are all set. There is no
  console address anywhere in the repository, which is what makes it safe for a
  fork to run. See [`docs/METRICS.md`](docs/METRICS.md).
- **Screen reporting (`topViews`) via a client beacon.** The UI has no router, so
  a path could never say which screen someone opened; the web app and the Android
  shell now report it to `POST /api/metrics/view`. The beacon is authenticated,
  validates the name against the contract's pattern, is rate limited, answers
  `204`, and does nothing at all when reporting is off.
- **Per-user attribution as a separate, off-by-default switch**
  (`METRICS_INCLUDE_USERS`). With it off — the default — no report names anyone.
- **A server test suite** — `cd server && npm test`, using Node's built-in
  runner. 47 tests: the opt-in gate (including the load-bearing "the injected
  fetch was never called"), the report's shape, the beacon's HTTP behaviour, and
  the shipped defaults.

### Notes

- The report is the console's traffic **schema v1** (`spore-admin`
  `docs/METRICS-API.md`), sent in the URL path and named again in
  `X-Spore-Metrics-Version`. No `windowEnd`: the console buckets by
  `periodSeconds`.
- Because nginx serves the SPA and its assets, the numbers describe **API
  requests only**; page views and screens come from the beacon. This is stated
  plainly in the docs rather than papered over.
- Visitor counting reuses `TRUSTED_PROXIES`; there is no second trust switch.

## v1.1.0 — Custom Themes & Dark Mode Toggle

### New Features
- **Custom themes** with 8-color-slot system (Dark, Light, Dark Accent 1/2, Light Accent 1/2, Warn, Danger)
- **Dark mode toggle** per custom theme — swaps dark/light color roles
- **Color picker editor** with hex input and preset swatches in Settings > Preferences
- **Mobile app theme sync** — custom themes auto-sync between web app and Android app
- **Mobile app theme editing** — edit existing custom themes with pre-filled fields

### Improvements
- **New CSS variable naming** — removed `retro-` prefix, renamed to semantic names (`dark`, `light`, `accent1`, `surface1`, etc.)
- **Tab-based navigation** replaced sidebar + bottom nav on web app
- **Player bar** now uses theme-aware colors
- **Card overlay labels** (artist, album, playlist titles) always render white for readability
- **Server-authoritative theme sync** on mobile — changes from web app appear on mobile automatically
- **Lifecycle-aware refresh** — theme list refreshes on every screen resume

### Bug Fixes
- Mobile theme save now awaits server sync before navigating back
- Fixed mixed-type map serialization error in mobile API calls
- Themes no longer overwritten by stale server data during sync

### Infrastructure
- Database: `custom_themes` table with `dark_mode` column
- New API endpoints: `GET/POST/PUT/DELETE /api/themes`
- Version bumped to 1.1.0

# Changelog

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

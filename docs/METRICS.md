# Usage reporting

Spore-Music can tell an admin console you run how much it is being used. It is a
report the app **pushes**: one short `POST` per minute with counts, never
anything the console can ask for. The console stores the numbers and draws the
traffic view on this app's page.

It is **off by default**, and there is **no console address anywhere in this
repository**. A fresh clone, a fork, and any install that has not configured it
send nothing at all — not a probe, not a retry, nothing. The feature is optional
forever: the app is complete with it switched off.

The contract is `spore-admin`'s `docs/METRICS-API.md` (schema **v1**). This
document is about what *this* app measures, which is less than the contract
allows.

## What this app can and cannot see

The container stack is **nginx for the site, Express for the API**:

```
browser ──► web (nginx) ──┬─ /            → the SPA (index.html, JS, CSS, covers, APKs)
                          └─ /api/…       → server (Express) ──► this reporter
```

So the reporter sees **API requests and nothing else**. It never sees the
document that rendered the page, the JavaScript bundle, a cover image, or an
Android APK download. Be blunt about that when reading the console:

| Console shows | This app reports | Read it as |
|---|---|---|
| Requests | `/api/*` requests the server served | *API requests*, not "everything the site did" |
| Response codes, bandwidth, top pages | the same `/api/*` traffic | API endpoints (`/api/albums/:id`), not pages |
| Page views | screens the signed-in client reported | screens opened, one per screen change |
| Screens (`topViews`) | the same screen names | what people actually used |
| Visits (`visitors`) | distinct client IPs per window | see *Counting visitors* below |

A page load is invisible to the server, because nginx answers it. That is why
`pageViews` and `topViews` come from the **client beacon** instead — the browser,
and the Android shell, tell the server which screen it just showed:

```
POST /api/metrics/view          { "view": "artists", "referrer": "news.example.org" }
  → 204, no body
```

- **Authenticated.** The beacon carries the session cookie; an anonymous one is
  accepted and thrown away, so a bot cannot pad the numbers.
- **Validated.** A screen name must match `^[a-z][a-z0-9-]{0,24}$` (the
  contract's rule) and be one the UI actually has; anything else is not
  recorded. It cannot be used to send free text anywhere.
- **Rate limited** per client (120/minute), so a client loop becomes a refusal
  rather than traffic.
- **Inert when reporting is off** — the endpoint still answers `204` and nothing
  is stored, which is why the client never needs to know whether reporting is on.

The names this app reports are its real screens: `dashboard`, `artists`,
`playlists`, `podcasts`, `audiobooks`, `album`, `artist`, `track`, `search`,
`playlist`, `podcast`, `author`, `book`, `settings`.

**Referrers** are hostnames only (`direct` when the browser sent none,
`internal` when the visit came from this app). The document request never reaches
the server, so the beacon reduces `document.referrer` to a hostname before
sending it, and the server reduces it again before it counts. A path or query
string never leaves the browser — a search term in a referrer cannot end up in
the console.

## Counting visitors

`visitors` is distinct clients **in one window**, from the peer address — or from
`CF-Connecting-IP` / `X-Forwarded-For` **only when the peer is a trusted proxy**,
which is the existing `TRUSTED_PROXIES` setting (see
[`CONFIGURATION.md`](CONFIGURATION.md#server)). This app has exactly one trust
model for client addresses, used by sessions, the blacklist and this report
alike; there is no second switch.

- **The container stack is already correct**: `docker/compose.yaml` sets
  `TRUSTED_PROXIES: "*"`, because the web container is the only route in.
- **A bare install with nginx on the same host** trusts loopback already.
- **A bare install with no proxy** must leave it alone: with nothing in front,
  every peer would be the client itself and a forwarded header would be a lie.

Get this wrong and `visitors` is `1` in every window — the honest number for
"everything arrived from the proxy", not a broken reporter.

## Enabling it

Three settings, all required together. Any one missing and the reporter is a
passthrough with no timer:

| Env var | Config key | Default | Meaning |
|---|---|---|---|
| `METRICS_ENABLED` | `metrics.enabled` | `false` | The switch |
| `METRICS_URL` | `metrics.url` | *(empty)* | The console's ingest endpoint, **including its schema path** (`/api/v1/`) |
| `METRICS_KEY` | `metrics.key` | *(empty)* | This app's key, from the console. Environment only — never a file in the repo |
| `METRICS_PERIOD` | `metrics.periodSeconds` | `60` | Seconds between reports |
| `METRICS_INCLUDE_USERS` | `metrics.includeUsers` | `false` | Name logged-in users (see below) |

The URL must be `http(s)`. Anything else — a `javascript:` URL, a typo without a
scheme — **disables reporting** instead of being coerced into something that
works.

Every report states its schema version twice: in the URL path (`/api/v1/…`,
which is yours to set) and in an `X-Spore-Metrics-Version: 1` header (which is
what the code was written against). The console refuses an unversioned call
rather than guessing, so a mistake is a loud one.

The boot log says which of the three is missing, so enabling it is not a guessing
game:

```
[metrics] off — not enabled (metrics.enabled / METRICS_ENABLED)
[metrics] off — metrics.url / METRICS_URL is not a usable http(s) URL
[metrics] off — metrics.key / METRICS_KEY is empty
[metrics] reporting to http://…/api/v1/metrics/music (schema v1) every 60s
```

### Per-user attribution is a second, separate decision

`METRICS_INCLUDE_USERS=true` adds `topUsers` to the report: each logged-in
username with its request and view counts for the window. It is **off by
default**, and turning it on means the console stores who used the app and when.

It needs usernames, which this app has (sessions resolve to a user), but the
resolution is done at most once per session per five minutes and the report is
anonymous until it succeeds — a database query does not belong on every request
just to label a number. With the setting off, nothing in a report identifies
anyone: no username, no user id, no email.

## What the reporter guarantees

- **One timer, one `POST` per period.** Aligned to the wall clock (`:00`, `:01`,
  …) rather than 60 s after boot, so the console's hourly buckets line up.
- **No `windowEnd`.** The console buckets by `periodSeconds`, so a repeated
  report over the same window is an overwrite, never a double count.
- **Failure is one log line per outage.** An unreachable console, a wrong key, a
  `4xx` — each is logged once, the window is dropped, and the next minute is a
  fresh attempt. Nothing is queued and nothing is retried in a storm. The
  console's own error text is included, so a `401` says "check METRICS_KEY" and a
  `400` quotes what it objected to.
- **Telemetry cannot break a request.** Counting happens in a `finish` listener
  that swallows its own errors; the beacon always answers `204`; the timer is
  never awaited by anything that serves a request.
- **No addresses are kept.** The visitor set is discarded when the window is
  reported and never written to a log or a database.
- **Paths leave as shapes.** An id is collapsed (`/api/albums/:id`), so a report
  cannot be used to walk somebody's library.
- **Unknown fields are ignored** by the console, so `appVersion` rides along
  without a version bump. This app reports schema `v1` and nothing else.

## What the console will show for this app

- **Visits** — distinct client addresses summed across one-minute windows, so
  somebody browsing for three minutes is three visits. It is not "unique people".
- **API requests** — including streaming requests but excluding `/api/metrics/*`,
  because a screen change is not a client syncing.
- **Screens** — the screens from the beacon, which is the only honest answer to
  "where did people go", since every screen has the same URL.
- **No page loads, no asset bytes, no APK downloads** — nginx owns those.

If the app is silent in the console, check in this order: the three settings are
present; the log line at boot names a URL and a version; the console answers `200`
(anything else is in the log, once); `TRUSTED_PROXIES` is right if `visitors`
looks stuck at `1`.

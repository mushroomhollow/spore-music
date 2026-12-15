/**
 * Usage reporting — the app telling an operator's console how much it is used.
 *
 * Off by default, and off unless *all three* of `enabled`, `url` and `key` are
 * configured. An install that has not opted in must not phone home, and a fork
 * must never report into somebody else's console by accident. Nothing here
 * touches app behaviour, the database or the response path: it is one counter,
 * one timer and one POST.
 *
 * Contract (spore-admin `docs/METRICS-API.md`, schema v1): one POST per window
 * carrying
 *   { periodSeconds, requests, visitors, pageViews, bytesSent, statusCodes,
 *     topPaths, topViews, topReferrers, apiRequests, appVersion }
 * plus `topUsers` only under `metrics.includeUsers`, beside the
 * `X-Spore-Metrics-Key` header. No `windowEnd` is sent: the console buckets by
 * `periodSeconds`, which keeps reports aligned and makes a repeat of the same
 * window an overwrite rather than a double count — that is what makes a retry
 * safe.
 *
 * The console's traffic API is versioned and refuses an unversioned call rather
 * than assuming one, because the reporters live in other repositories and will
 * fall out of step with it. So every report states its schema version *twice*:
 * in the URL (`/api/v1/metrics/<app>`, which is what an operator edits when they
 * point at another console) and in the `X-Spore-Metrics-Version` header (which
 * is what this code was written against, so a config typo cannot silently
 * change the contract the code assumes).
 *
 * What this app can and cannot see, because the report must not pretend:
 *
 *   - The web container's nginx serves the SPA and its assets, and proxies
 *     `/api/` here. So `requests`, `statusClasses`, `bytesSent` and `topPaths`
 *     describe **API requests only** — the document, the JS/CSS and the cover
 *     images never reach this process.
 *   - Consequently a page load is invisible. `pageViews` and `topViews` come
 *     from the client beacon (`POST /api/metrics/view`), which reports the
 *     screen someone actually opened; the SPA has no router, so a path could
 *     not say it anyway.
 *   - `visitors` is one IP per window, from the peer address — or from the
 *     forwarding headers when `identifyClient` is wired to the deployment's
 *     trusted-proxy list (see `lib/net.js`). With no proxy configured to be
 *     trusted, every visit is the proxy's address and the number stays at 1.
 *
 * Rules this module is built to keep:
 *   - telemetry never blocks, crashes or slows a request (a `finish` listener
 *     that swallows its own errors, one timer that is never awaited);
 *   - no backlog: a window that could not be delivered is dropped, not queued;
 *   - no addresses are persisted anywhere — the visitor set dies with the
 *     window and never reaches a log;
 *   - paths leave as shapes, not identities: an id in a path is collapsed, so a
 *     report can never be used to walk the library.
 */

// The reporting schema this code speaks. Sent as `X-Spore-Metrics-Version` and
// expected in the URL path; a bump here is a contract change, not a refactor.
const SCHEMA_VERSION = 1;

// How many distinct names a window may hold, and how many are reported. The cap
// is what keeps a misbehaving client from turning `views` into a dump.
const MAX_VIEWS = 50;
const MAX_REFERRERS = 50;
const TOP_REFERRERS = 15;
const TOP_VIEWS = 15;
const TOP_USERS = 25;
// A view name is a UI tab, not free text: lowercase, short, no slashes. This is
// the contract's pattern (`METRICS-API.md` §Optional fields), so a name the
// console would drop is never counted here either.
const VIEW_RE = /^[a-z][a-z0-9-]{0,24}$/;
// Session -> user lookups are cached, because resolving one is a database query
// and the reporter is on the request path. Keyed by the token's SHA-256 so the
// raw credential is never held in memory by this module.
const USER_CACHE_TTL_MS = 5 * 60 * 1000;
const USER_CACHE_MAX = 500;

const DEFAULT_PERIOD_SECONDS = 60;
// The console asks for no more than one report per 30 s; clamp rather than
// trust a typo in a config file.
const MIN_PERIOD_SECONDS = 30;
const MAX_PERIOD_SECONDS = 3600;
const REQUEST_TIMEOUT_MS = 5000;
const TOP_PATHS = 25;
// A Set of client identifiers is bounded: a busy or hostile hour must not turn
// visitor counting into unbounded memory. Beyond the cap the window undercounts,
// which is the honest failure for a number labelled "visits".
const MAX_VISITORS = 20000;
const STATUS_CLASSES = ['2xx', '3xx', '4xx', '5xx'];

// Static assets are not page views.
const ASSET_EXT =
  /\.(?:js|mjs|css|map|json|txt|xml|webmanifest|png|jpe?g|gif|webp|avif|bmp|tiff?|svg|ico|woff2?|ttf|otf|eot|mp4|webm|mov|m4v|avi|mkv|mp3|wav|ogg|zip|apk)$/i;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** The report target, or null when it is not a usable http(s) URL. */
function parseTarget(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (!url.hostname) return null;
  return url.toString();
}

function clampPeriod(seconds) {
  const n = parseInt(seconds, 10);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_PERIOD_SECONDS;
  return Math.min(MAX_PERIOD_SECONDS, Math.max(MIN_PERIOD_SECONDS, n));
}

/** Milliseconds until the next wall-clock boundary for this period. */
function msUntilNextBoundary(nowMs, periodSeconds) {
  const period = clampPeriod(periodSeconds) * 1000;
  const intoPeriod = Number(nowMs) % period;
  // Landing exactly on a boundary waits a whole period: the window just opening
  // is empty, and an immediate report of zeros says nothing.
  return intoPeriod === 0 ? period : period - intoPeriod;
}

/** True for a request that rendered a page rather than fetched an asset. */
function isPagePath(path) {
  if (typeof path !== 'string' || !path.startsWith('/')) return false;
  if (path.startsWith('/api')) return false;
  return !ASSET_EXT.test(path.split('?')[0]);
}

/**
 * Collapse identifiers so a path is a shape: `/api/albums/12` ->
 * `/api/albums/:id`. An id names one row in somebody's library and a report has
 * no business carrying it.
 */
function normalizePath(path) {
  let out = String(path || '/').split('?')[0];
  out = out.replace(UUID_RE, ':id');
  out = out.replace(/\/\d+/g, '/:id');
  if (out.length > 1 && out.endsWith('/')) out = out.slice(0, -1);
  return out || '/';
}

/**
 * Who made this request, with no header trust at all: the socket address.
 *
 * A caller that knows its deployment sits behind a proxy passes
 * `identifyClient` instead (spore-music wires it to `lib/net.resolveClientIp`
 * with the configured `TRUSTED_PROXIES`), because with no proxy in front any
 * client can write `X-Forwarded-For` itself and counting it would let anyone
 * invent visitors.
 */
function clientId(req) {
  const address = (req && req.socket && req.socket.remoteAddress) || '';
  return String(address).replace(/^::ffff:/, '');
}

function newWindow(startedAt) {
  return {
    startedAt,
    requests: 0,
    pageViews: 0,
    bytesSent: 0,
    statusCodes: { '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0 },
    paths: new Map(),
    visitors: new Set(),
    // Which screens the SPA reported (it has no URLs to count) and per-user
    // tallies when the operator opted into attribution.
    views: new Map(),
    users: new Map(),
    // Where arrivals came from (hostname only) and how much of the traffic was
    // the API rather than the app.
    referrers: new Map(),
    apiRequests: 0,
  };
}

/** The report body for one window. */
function payloadOf(window, periodSeconds, appVersion, includeUsers) {
  const topPaths = [...window.paths.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, TOP_PATHS)
    .map(([path, count]) => ({ path, count }));

  const payload = {
    periodSeconds,
    requests: window.requests,
    visitors: window.visitors.size,
    pageViews: window.pageViews,
    bytesSent: window.bytesSent,
    statusCodes: { ...window.statusCodes },
    topPaths,
  };

  // Which screen people actually opened. The SPA is one document with no
  // routing, so a path can only ever say "/" — this is the field that answers
  // "where did they go".
  if (window.views.size) {
    payload.topViews = [...window.views.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .slice(0, TOP_VIEWS)
      .map(([view, count]) => ({ view, count }));
  }

  // Where arrivals came from — hostnames and labels only, never a URL.
  if (window.referrers.size) {
    payload.topReferrers = [...window.referrers.entries()]
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, TOP_REFERRERS)
      .map(([host, count]) => ({ host, count }));
  }

  // A dimension of `requests`, not an extra count: the console draws
  // app = requests - apiRequests. Sent even when zero, so a quiet window is
  // known to have been reported rather than missing.
  payload.apiRequests = window.apiRequests;

  // Opt-in only: a default install must never name a person, because that is the
  // promise the public documentation makes.
  if (includeUsers && window.users.size) {
    payload.topUsers = [...window.users.entries()]
      .sort((a, b) => b[1].requests - a[1].requests || (a[0] < b[0] ? -1 : 1))
      .slice(0, TOP_USERS)
      .map(([user, counts]) => ({ user, requests: counts.requests, views: counts.views }));
  }

  // Unknown fields are ignored by the console by design, so this is additive: it
  // lets the dashboard say which app version produced a number.
  if (appVersion) payload.appVersion = appVersion;

  return payload;
}

/**
 * The host an arrival came from, as a hostname — or a label, never a URL.
 *
 * Here the value is supplied by the client beacon, which is the only place that
 * can see it: nginx serves the document, so this server never receives the
 * request that carried a `Referer`. The beacon reduces `document.referrer` to a
 * hostname before sending (and this function reduces it again, because a client
 * is not trusted to have done it). A full URL is reduced here too, so an older
 * or hand-written client cannot leak a path or a search term.
 *
 * `direct` is the honest bucket for "nobody referred this" — a typed address, an
 * app handoff, or a referrer policy that sent nothing. `internal` means the
 * visitor was already inside this app.
 */
function referrerLabel(raw, ownHost) {
  if (typeof raw !== 'string') return 'direct';
  const value = raw.trim();
  if (!value) return 'direct';

  let host = value;
  if (/^https?:\/\//i.test(value)) {
    try {
      host = new URL(value).hostname;
    } catch {
      return 'direct';
    }
  } else if (value.includes('/')) {
    // Not a host and not a URL we will parse: discard rather than guess.
    return 'direct';
  }

  host = host.toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '');
  if (!host) return 'direct';

  const own = String(ownHost || '')
    .toLowerCase()
    .replace(/:\d+$/, '')
    .replace(/^www\./, '');
  if (own && host === own) return 'internal';

  // A hostname has a dot; anything else is a label we do not accept as one.
  if (!/^[a-z0-9.-]+$/.test(host) || !host.includes('.')) return 'direct';
  return host;
}

/**
 * createCollector(config) -> { middleware, flush, start, stop, status, recordView, noteUser }
 *
 * `logger`, `fetchImpl`, `now` and `identifyClient` are injectable so the
 * behaviour can be tested without a network, a clock or a proxy.
 */
function createCollector(options = {}) {
  const logger = options.logger || console;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const now = options.now || Date.now;
  const identifyClient =
    typeof options.identifyClient === 'function' ? options.identifyClient : clientId;

  const periodSeconds = clampPeriod(options.periodSeconds);
  const target = parseTarget(options.url);
  const key = typeof options.key === 'string' ? options.key.trim() : '';
  const appVersion = typeof options.appVersion === 'string' ? options.appVersion.trim() : '';
  const wanted = Boolean(options.enabled);
  // Per-user attribution is a separate decision from reporting at all: it names
  // people. Off unless the deployment asks for it, and it degrades to nothing if
  // there is no way to resolve a session to a user.
  const includeUsers = Boolean(options.includeUsers) && typeof options.resolveUser === 'function';

  // Why reporting is not running, in the operator's terms. Null = it is.
  let reason = null;
  if (!wanted) reason = 'not enabled (metrics.enabled / METRICS_ENABLED)';
  else if (!target) reason = 'metrics.url / METRICS_URL is not a usable http(s) URL';
  else if (!key) reason = 'metrics.key / METRICS_KEY is empty';
  else if (typeof fetchImpl !== 'function') reason = 'this Node has no fetch';

  const active = reason === null;

  let window = newWindow(now());
  let timer = null;
  let alignTimer = null;
  let failing = false;
  let notedSchema = false;

  // session-token hash -> { user, at }. Filled lazily: resolving a session is a
  // database query, so a request that misses does its counting anonymously and
  // the next one is attributed. A beacon warms it for the whole session anyway.
  const userCache = new Map();
  const userPending = new Set();

  function tokenHash(token) {
    return require('crypto').createHash('sha256').update(String(token)).digest('hex');
  }

  /** The authenticated user for this request, if we can answer without a query. */
  function requestUser(req) {
    if (!includeUsers) return null;
    const token = req.cookies && req.cookies.device_token;
    if (!token) return null;

    const hash = tokenHash(token);
    const hit = userCache.get(hash);
    if (hit) {
      if (now() - hit.at < USER_CACHE_TTL_MS) return hit.user;
      userCache.delete(hash);
    }

    if (!userPending.has(hash)) {
      userPending.add(hash);
      Promise.resolve()
        .then(() => options.resolveUser(token))
        .then((name) => {
          if (!name) return;
          if (userCache.size >= USER_CACHE_MAX) userCache.clear();
          userCache.set(hash, { user: String(name), at: now() });
        })
        .catch(() => { /* attribution is best-effort, never an error */ })
        .finally(() => userPending.delete(hash));
    }
    return null;
  }

  /** Remember a session -> user mapping the caller has already resolved. */
  function noteUser(token, user) {
    if (!includeUsers || !token || !user) return;
    if (userCache.size >= USER_CACHE_MAX) userCache.clear();
    userCache.set(tokenHash(token), { user: String(user), at: now() });
  }

  function bumpUser(user, field) {
    if (!includeUsers || !user) return;
    const entry = window.users.get(user) || { requests: 0, views: 0 };
    entry[field] += 1;
    window.users.set(user, entry);
  }

  /**
   * A screen the SPA showed. Called by the beacon route, which is why the view
   * name is validated here: the cap and the pattern are what stop a client from
   * turning this into a free-text channel to the console.
   *
   * A screen the user is looking at is this app's page view: the document came
   * from nginx and was never seen here, so the beacon is the only witness that
   * a page appeared at all.
   */
  function recordView(view, user, referrer, ownHost) {
    if (!active) return false;
    if (typeof view !== 'string' || !VIEW_RE.test(view)) return false;
    if (!window.views.has(view) && window.views.size >= MAX_VIEWS) return false;

    window.views.set(view, (window.views.get(view) || 0) + 1);
    // A screen the user is looking at is this app's page view: the document came
    // from nginx and was never seen here, so the beacon is the only witness that
    // a page appeared at all.
    window.pageViews += 1;
    bumpUser(user, 'views');

    // One referrer per arrival: the beacon fires once per screen, the document's
    // referrer is the same for each of them, and a visit's first screen is what
    // "where did they come from" means.
    const label = referrerLabel(referrer, ownHost);
    if (window.referrers.has(label) || window.referrers.size < MAX_REFERRERS) {
      window.referrers.set(label, (window.referrers.get(label) || 0) + 1);
    }
    return true;
  }

  function count(method, path, who, res, user) {
    window.requests += 1;
    bumpUser(user, 'requests');

    const isApi = path.startsWith('/api');
    const isBeacon = path.startsWith('/api/metrics');

    // The API share of this window's requests. The telemetry beacon is excluded:
    // it is an API call only in the routing sense, and counting it would read as
    // "the phones are syncing" every time somebody changes tab.
    if (isApi && !isBeacon) window.apiRequests += 1;

    const cls = `${Math.floor((Number(res.statusCode) || 0) / 100)}xx`;
    if (STATUS_CLASSES.includes(cls)) window.statusCodes[cls] += 1;

    // Compressed or streamed responses often carry no content-length; not
    // knowing the size is acceptable, inventing one is not.
    const length = Number(res.getHeader('content-length'));
    if (Number.isFinite(length) && length > 0) window.bytesSent += length;

    if (who && window.visitors.size < MAX_VISITORS) window.visitors.add(who);

    // The busiest endpoints. Behind nginx every path that reaches this process
    // is /api/…, so for this app the console's "top pages" card is a list of API
    // endpoints — which is what the report documents it as. Ids are collapsed,
    // so an endpoint is a shape and never somebody's album id.
    if (!isBeacon && (isApi || (method === 'GET' && isPagePath(path)))) {
      const normalized = normalizePath(path);
      window.paths.set(normalized, (window.paths.get(normalized) || 0) + 1);
    }

    // A document this server itself rendered is a page view. It cannot happen
    // with the container stack (nginx serves the SPA) and the branch stays
    // correct if the API is ever mounted as the whole site; the beacon above is
    // what carries page views in practice.
    if (!isApi && method === 'GET' && isPagePath(path)) window.pageViews += 1;
  }

  function middleware(req, res, next) {
    if (!active) return next();
    const method = req.method;
    const path = req.path || req.url || '/';
    // Read the client now: the socket is still there, and the response can
    // finish long after the request was routed.
    let who = '';
    try {
      who = identifyClient(req) || '';
    } catch {
      /* an address we cannot resolve is a missed visitor, not an error */
    }
    const user = requestUser(req);
    res.on('finish', () => {
      try {
        count(method, path, who, res, user);
      } catch {
        /* counting must never break a response */
      }
    });
    return next();
  }

  function takeWindow() {
    const taken = window;
    window = newWindow(now());
    return taken;
  }

  function noteFailure(problem) {
    if (failing) return; // logged once per outage, not once per minute
    failing = true;
    logger.warn(`[metrics] report failed (${note(problem)}); retrying next window`);
  }

  function note(problem) {
    if (!problem) return '';
    if (problem === 'timeout') return `${target} timed out after ${REQUEST_TIMEOUT_MS} ms`;
    if (problem === 'unauthorized') return `${target} rejected the key (401) — check METRICS_KEY`;
    return `${target}: ${problem}`;
  }

  /**
   * The console's own words for a refusal, so the one log line an operator gets
   * names the fix ("missing metrics schema version — …") instead of a status
   * code. Bounded and never thrown: a log must not become a second failure.
   */
  async function readError(res) {
    try {
      if (!res || typeof res.text !== 'function') return '';
      const text = await res.text();
      if (!text) return '';
      try {
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed.error === 'string') return parsed.error.slice(0, 300);
      } catch {
        /* not JSON — fall through to the raw body */
      }
      return String(text).replace(/\s+/g, ' ').trim().slice(0, 300);
    } catch {
      return '';
    }
  }

  /**
   * A report can succeed and still be stale. The console answers with
   * `X-Spore-Metrics-Latest` naming the schema it now considers current, so if
   * that ever exceeds what this code speaks, one log line says so — the fix is an
   * upgrade, not a config change, and nobody would otherwise notice.
   */
  async function noteSchema(res) {
    if (notedSchema) return;
    try {
      const raw =
        res && res.headers && typeof res.headers.get === 'function'
          ? res.headers.get('x-spore-metrics-latest')
          : null;
      const latest = Number.parseInt(raw, 10);
      if (Number.isFinite(latest) && latest > SCHEMA_VERSION) {
        notedSchema = true;
        logger.warn(
          `[metrics] this console expects reporting schema v${latest}; this app speaks v${SCHEMA_VERSION} — upgrade spore-music`
        );
      }
    } catch {
      /* a missing header is not an error */
    }
  }

  /**
   * Send the window that has accumulated and start a fresh one. The reset
   * happens before the POST, so a slow or hanging console cannot swallow the
   * next window's counts. Returns a description of what was sent, for tests and
   * for a caller that wants to log it.
   */
  async function flush() {
    if (!active) return { ok: false, reason };
    const counts = takeWindow();
    const payload = payloadOf(counts, periodSeconds, appVersion, includeUsers);

    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    if (deadline.unref) deadline.unref();

    try {
      const res = await fetchImpl(target, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Spore-Metrics-Key': key,
          // The schema this code was written against. The URL carries it too, but
          // an operator edits a path and cannot change what the code assumes, so
          // both are sent and a disagreement is visible on the console.
          'X-Spore-Metrics-Version': String(SCHEMA_VERSION),
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!res || !res.ok) {
        // The console puts the actionable reason in the body ("missing metrics
        // schema version — …"); "HTTP 400" alone sends an operator looking in the
        // wrong place, so it is read once and folded into the single log line.
        const detail = await readError(res);
        noteFailure(
          res && res.status === 401
            ? 'unauthorized'
            : `HTTP ${res ? res.status : 'no response'}${detail ? `: ${detail}` : ''}`
        );
        return { ok: false, status: res && res.status, payload };
      }

      noteSchema(res);
      if (failing) {
        failing = false;
        logger.log('[metrics] reporting restored');
      }
      return { ok: true, status: res.status, payload };
    } catch (err) {
      noteFailure(err && err.name === 'AbortError' ? 'timeout' : (err && err.message) || 'request failed');
      return { ok: false, error: (err && err.message) || String(err), payload };
    } finally {
      clearTimeout(deadline);
    }
  }

  function start() {
    if (!active) {
      logger.log(`[metrics] off — ${reason}`);
      return false;
    }
    logger.log(`[metrics] reporting to ${target} (schema v${SCHEMA_VERSION}) every ${periodSeconds}s`);
    if (includeUsers) {
      logger.log('[metrics] per-user attribution is ON — reports will name logged-in users (metrics.includeUsers)');
    }
    if (timer || alignTimer) return true;

    // Aligned to the wall clock (:00, :01, …) rather than 60 s after boot, so the
    // console's hourly grouping lines up across apps. One timer, one POST per
    // period, and the POST is never awaited by anything that matters.
    const tick = () => {
      flush().catch(() => {});
    };
    alignTimer = setTimeout(() => {
      alignTimer = null;
      tick();
      timer = setInterval(tick, periodSeconds * 1000);
      if (timer.unref) timer.unref();
    }, msUntilNextBoundary(now(), periodSeconds));
    if (alignTimer.unref) alignTimer.unref();
    return true;
  }

  function stop() {
    if (alignTimer) clearTimeout(alignTimer);
    if (timer) clearInterval(timer);
    alignTimer = null;
    timer = null;
  }

  /** Current counters without consuming them — for a health/debug read. */
  function status() {
    return {
      enabled: wanted,
      active,
      reason,
      url: target,
      schemaVersion: SCHEMA_VERSION,
      periodSeconds,
      timerRunning: Boolean(timer || alignTimer),
      window: { ...payloadOf(window, periodSeconds, appVersion, includeUsers) },
      includeUsers,
    };
  }

  return { middleware, flush, start, stop, status, recordView, noteUser, payloadOf, normalizePath };
}

module.exports = {
  createCollector,
  parseTarget,
  clampPeriod,
  msUntilNextBoundary,
  isPagePath,
  normalizePath,
  clientId,
  referrerLabel,
  payloadOf,
  SCHEMA_VERSION,
  DEFAULT_PERIOD_SECONDS,
  MIN_PERIOD_SECONDS,
  MAX_PERIOD_SECONDS,
  TOP_PATHS,
  TOP_VIEWS,
  TOP_USERS,
  MAX_VIEWS,
  VIEW_RE,
  MAX_VISITORS,
  REQUEST_TIMEOUT_MS,
};

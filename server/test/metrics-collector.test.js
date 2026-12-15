const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const {
  createCollector,
  parseTarget,
  clampPeriod,
  msUntilNextBoundary,
  normalizePath,
  isPagePath,
  clientId,
  referrerLabel,
  MIN_PERIOD_SECONDS,
  TOP_PATHS,
  TOP_VIEWS,
  MAX_VIEWS,
  VIEW_RE,
} = require('../lib/metricsCollector');
const { resolveClientIp } = require('../lib/net');

const KEY = 'test-key-not-a-real-one';

function quietLogger() {
  const lines = [];
  return {
    lines,
    log: (m) => lines.push(String(m)),
    warn: (m) => lines.push(String(m)),
  };
}

/** Minimal express-shaped req/res pair. Emits `finish` like a real response. */
function exchange({ method = 'GET', path = '/', headers = {}, cookies = {}, remoteAddr = '10.0.0.5', status = 200, length } = {}) {
  const req = { method, path, url: path, headers, cookies, socket: { remoteAddress: remoteAddr } };
  const res = new EventEmitter();
  res.statusCode = status;
  res.getHeader = (name) => (String(name).toLowerCase() === 'content-length' ? length : undefined);
  const next = () => {};
  return { req, res, next };
}

/** One request through the collector's middleware, finished. */
function hit(collector, opts) {
  const { req, res, next } = exchange(opts);
  collector.middleware(req, res, next);
  res.emit('finish');
}

function collector(overrides = {}) {
  const logger = quietLogger();
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => '' };
  };
  const instance = createCollector({
    enabled: true,
    url: 'http://console.test:4080/api/v1/metrics/music',
    key: KEY,
    periodSeconds: 60,
    logger,
    fetchImpl,
    ...overrides,
  });
  return { instance, calls, logger };
}

test('reporting is off unless enabled, a url and a key are all present', async () => {
  const cases = [
    [{ enabled: false }, /not enabled/],
    [{ enabled: true, url: '' }, /url/i],
    [{ enabled: true, key: '' }, /key/i],
    [{ enabled: true, url: 'javascript:alert(1)' }, /url/i],
  ];
  for (const [overrides, reason] of cases) {
    const { instance, calls } = collector(overrides);
    const status = instance.status();
    assert.equal(status.active, false, JSON.stringify(overrides));
    assert.match(status.reason, reason);
    const out = await instance.flush();
    assert.equal(out.ok, false);
    assert.equal(calls.length, 0, 'a disabled collector must not make a request');
  }
});

test('the default configuration sends nothing at all', async () => {
  // The shape a fresh clone has: never opted in.
  const instance = createCollector({ enabled: false, url: '', key: '' });
  const status = instance.status();
  assert.equal(status.enabled, false);
  assert.equal(status.active, false);
  assert.equal(status.url, null, 'no default URL exists in the code');
  assert.equal(instance.recordView('artists'), false);
  const out = await instance.flush();
  assert.equal(out.ok, false);
});

test('with reporting off the middleware is a passthrough', () => {
  const instance = createCollector({ enabled: false, url: '', key: '' });
  hit(instance, { path: '/api/tracks' });
  assert.equal(instance.status().window.requests, 0, 'nothing is counted');
  assert.equal(instance.status().window.pageViews, 0);
});

test('one report carries the counts the console documents', async () => {
  const { instance, calls } = collector();
  hit(instance, { path: '/api/tracks', status: 200, length: 1000, remoteAddr: '1.1.1.1' });
  hit(instance, { path: '/api/tracks', status: 200, length: 500, remoteAddr: '1.1.1.1' });
  hit(instance, { path: '/api/albums/7', status: 200, length: 300, remoteAddr: '2.2.2.2' });
  hit(instance, { path: '/api/nope', status: 404, length: 20, remoteAddr: '2.2.2.2' });
  hit(instance, { path: '/api/boom', status: 500, length: 20, remoteAddr: '3.3.3.3' });
  instance.recordView('dashboard', null, '', 'music.example.com');

  const out = await instance.flush();
  assert.equal(out.ok, true);
  assert.equal(calls.length, 1);

  const payload = JSON.parse(calls[0].init.body);
  assert.equal(calls[0].url, 'http://console.test:4080/api/v1/metrics/music');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.headers['X-Spore-Metrics-Key'], KEY);
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0].init.headers['X-Spore-Metrics-Version'], '1',
    'the schema this code was written against, independent of the URL an operator edits');

  assert.equal(payload.periodSeconds, 60);
  assert.equal(payload.requests, 5, 'every request this process served');
  assert.equal(payload.apiRequests, 5, 'all of them are API requests — nginx owns the rest');
  assert.equal(payload.visitors, 3, 'distinct clients in this window');
  assert.equal(payload.pageViews, 1, 'the one screen the client reported');
  assert.equal(payload.bytesSent, 1000 + 500 + 300 + 20 + 20);
  assert.deepEqual(payload.statusCodes, { '2xx': 3, '3xx': 0, '4xx': 1, '5xx': 1 });
  assert.deepEqual(payload.topPaths, [
    { path: '/api/tracks', count: 2 },
    { path: '/api/albums/:id', count: 1 },
    { path: '/api/boom', count: 1 },
    { path: '/api/nope', count: 1 },
  ]);
  assert.deepEqual(payload.topViews, [{ view: 'dashboard', count: 1 }]);
  assert.equal('windowEnd' in payload, false, 'omitted on purpose: the console buckets by period');
});

test('visitors reset every window, and repeat clients count once per window', async () => {
  const { instance, calls } = collector();
  hit(instance, { remoteAddr: '1.1.1.1' });
  hit(instance, { remoteAddr: '1.1.1.1' });
  hit(instance, { remoteAddr: '9.9.9.9' });
  await instance.flush();

  hit(instance, { remoteAddr: '1.1.1.1' });
  await instance.flush();

  assert.equal(JSON.parse(calls[0].init.body).visitors, 2);
  assert.equal(JSON.parse(calls[1].init.body).visitors, 1, 'not "unique people today"');
});

test('the visitor set is discarded, never retained', async () => {
  const { instance } = collector();
  hit(instance, { remoteAddr: '1.1.1.1' });
  await instance.flush();
  const after = instance.status().window;
  assert.equal(after.requests, 0, 'the window was consumed');
  assert.equal(after.visitors, 0, 'and its addresses are gone');
});

test('a forwarding header is ignored unless the peer is a trusted proxy', async () => {
  // Default: the socket address, which no client can write.
  assert.equal(
    clientId({ headers: { 'cf-connecting-ip': '8.8.8.8', 'x-forwarded-for': '8.8.4.4' }, socket: { remoteAddress: '192.0.2.5' } }),
    '192.0.2.5'
  );

  // The deployment's own rule: only a peer inside TRUSTED_PROXIES is believed.
  // Documentation addresses (TEST-NET-1) keep the fixture free of any real LAN.
  const { instance, calls } = collector({
    identifyClient: (req) => resolveClientIp(req, ['192.0.2.0/24']),
  });
  // The web container (trusted) reports the real client.
  hit(instance, { remoteAddr: '192.0.2.5', headers: { 'cf-connecting-ip': '203.0.113.7' } });
  // A direct client (untrusted) cannot invent one.
  hit(instance, { remoteAddr: '198.51.100.9', headers: { 'cf-connecting-ip': '8.8.8.8' } });
  await instance.flush();

  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.visitors, 2);
  assert.equal(calls[0].init.body.includes('8.8.8.8'), false, 'the forged address never appears');
});

test('ids in paths leave as shapes, never as identities', async () => {
  const { instance, calls } = collector();
  const uuid = '9f1d3a5c-1111-2222-3333-444455556666';
  hit(instance, { path: `/api/albums/${uuid}/tracks`, status: 200, length: 4000 });
  hit(instance, { path: '/api/stream/12', status: 206, length: 4000 });
  await instance.flush();

  const body = calls[0].init.body;
  assert.equal(body.includes(uuid), false, 'a uuid names one album and must not be reported');
  const paths = JSON.parse(body).topPaths.map((p) => p.path);
  assert.deepEqual(paths.sort(), ['/api/albums/:id/tracks', '/api/stream/:id'].sort());
});

test('topPaths is capped at 25 and ordered by count', async () => {
  const { instance, calls } = collector();
  for (let i = 0; i < TOP_PATHS + 10; i += 1) hit(instance, { path: `/api/page-${i}` });
  hit(instance, { path: '/api/page-0' });
  hit(instance, { path: '/api/page-0' });
  await instance.flush();

  const { topPaths, requests } = JSON.parse(calls[0].init.body);
  assert.equal(topPaths.length, TOP_PATHS);
  assert.deepEqual(topPaths[0], { path: '/api/page-0', count: 3 });
  assert.equal(requests, TOP_PATHS + 12, 'the cap applies to paths, not to the request count');
});

test('a failed report is logged once per outage and never queued', async () => {
  let attempt = 0;
  const { instance, calls, logger } = collector({
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      attempt += 1;
      if (attempt === 1) return { ok: false, status: 401 };
      if (attempt === 2) throw new Error('connect ECONNREFUSED');
      return { ok: true, status: 200 };
    },
  });

  hit(instance, {});
  await instance.flush(); // 401
  hit(instance, {});
  await instance.flush(); // refused
  hit(instance, {});
  await instance.flush(); // recovered

  const warnings = logger.lines.filter((l) => l.startsWith('[metrics] report failed'));
  assert.equal(warnings.length, 1, 'one line for the whole outage, not one per minute');
  assert.match(warnings[0], /401/, 'and it names the likely cause');
  assert.ok(logger.lines.some((l) => /restored/.test(l)));
  assert.equal(calls.length, 3, 'three windows, three attempts — no backlog replay');
  assert.equal(JSON.parse(calls[2].init.body).requests, 1);
});

test('a hanging console cannot swallow the next window or the request path', async () => {
  let release;
  const { instance } = collector({
    fetchImpl: () => new Promise((resolve) => { release = () => resolve({ ok: true, status: 200 }); }),
  });
  hit(instance, {});
  const pending = instance.flush();
  hit(instance, {});
  assert.equal(instance.status().window.requests, 1, 'counting continued during the POST');
  release();
  assert.equal((await pending).ok, true);
});

test('the timer is not the request path: start, report, stop', async () => {
  const { instance, calls } = collector({ periodSeconds: MIN_PERIOD_SECONDS });
  hit(instance, {});
  assert.equal(instance.start(), true);
  assert.equal(instance.status().timerRunning, true);
  instance.stop();
  assert.equal(instance.status().timerRunning, false);
  assert.equal(calls.length, 0, 'starting the timer does not post on its own');
});

test('a disabled collector starts no timer at all', () => {
  const { instance, logger } = collector({ enabled: false });
  assert.equal(instance.start(), false);
  assert.equal(instance.status().timerRunning, false);
  assert.match(logger.lines.join('\n'), /\[metrics\] off — not enabled/);
});

test('reports are aligned to the wall clock, not to boot time', () => {
  assert.equal(msUntilNextBoundary(0, 60), 60_000, 'a window opening now waits a full period');
  assert.equal(msUntilNextBoundary(1, 60), 59_999);
  assert.equal(msUntilNextBoundary(59_999, 60), 1);
  assert.equal(msUntilNextBoundary(60_000, 60), 60_000);
  assert.equal(msUntilNextBoundary(90_000, 60), 30_000);
});

test('a period below the console minimum is clamped up', () => {
  assert.equal(clampPeriod('5'), MIN_PERIOD_SECONDS);
  assert.equal(clampPeriod(0), 60);
  assert.equal(clampPeriod('junk'), 60);
  assert.equal(clampPeriod('900'), 900);
});

test('the target must be http(s) and is kept verbatim', () => {
  assert.equal(parseTarget('https://console.example/api/v1/metrics/music'), 'https://console.example/api/v1/metrics/music');
  assert.equal(parseTarget(' https://console.example/m '), 'https://console.example/m');
  assert.equal(parseTarget('file:///etc/passwd'), null);
  assert.equal(parseTarget('data:text/plain,hi'), null);
  assert.equal(parseTarget('not a url'), null);
  assert.equal(parseTarget(''), null);
  assert.equal(parseTarget(null), null);
});

test('the beacon is a request but not API traffic', async () => {
  const { instance, calls } = collector();
  hit(instance, { path: '/api/tracks' });
  hit(instance, { path: '/api/metrics/view', method: 'POST', status: 204 });
  await instance.flush();

  const payload = JSON.parse(calls[0].init.body);
  assert.equal(payload.requests, 2, 'the beacon is still a request');
  assert.equal(payload.apiRequests, 1, 'but a screen change is not the client syncing');
  assert.deepEqual(payload.topPaths, [{ path: '/api/tracks', count: 1 }], 'and it has no path of its own');
});

test('page-view detection ignores assets and the API', () => {
  assert.equal(isPagePath('/'), true);
  assert.equal(isPagePath('/library'), true);
  assert.equal(isPagePath('/api/tracks'), false);
  assert.equal(isPagePath('/assets/app.js'), false);
  assert.equal(isPagePath('/apk/spore-music-v0.0.56.apk'), false);
  assert.equal(isPagePath('/favicon.ico'), false);
});

test('path normalisation keeps the shape and drops the ids', () => {
  assert.equal(normalizePath('/'), '/');
  assert.equal(normalizePath('/api/albums'), '/api/albums');
  assert.equal(normalizePath('/api/albums/12'), '/api/albums/:id');
  assert.equal(normalizePath('/api/tracks/12/'), '/api/tracks/:id');
  assert.equal(normalizePath('/api/albums/9f1d3a5c-1111-2222-3333-444455556666'), '/api/albums/:id');
});

// ── Views: the SPA has no URLs, so the client reports the screen ────────────

test('a view the app reported reaches the report', async () => {
  const { instance, calls } = collector();
  assert.equal(instance.recordView('artists'), true);
  instance.recordView('artists');
  instance.recordView('audiobooks');
  await instance.flush();
  assert.deepEqual(JSON.parse(calls[0].init.body).topViews, [
    { view: 'artists', count: 2 },
    { view: 'audiobooks', count: 1 },
  ]);
  assert.equal(JSON.parse(calls[0].init.body).pageViews, 3, 'each reported screen is a page view');
});

test('the view field is a screen name, not a free-text channel', async () => {
  const { instance, calls } = collector();
  for (const bad of ['/admin', 'UPPER', 'a b', 'x'.repeat(40), 'path/to', '', null, 42, {}]) {
    assert.equal(instance.recordView(bad), false, JSON.stringify(bad));
  }
  assert.equal(instance.recordView('audio-books'), true, 'hyphens are fine');
  await instance.flush();
  const views = JSON.parse(calls[0].init.body).topViews;
  assert.deepEqual(views, [{ view: 'audio-books', count: 1 }], 'nothing invalid got through');
});

test('the view pattern is the contract\'s, not a looser one', () => {
  assert.equal(VIEW_RE.test('a'), true);
  assert.equal(VIEW_RE.test('a' + 'b'.repeat(24)), true, '25 characters is the maximum');
  assert.equal(VIEW_RE.test('a' + 'b'.repeat(25)), false, '26 is not');
  assert.equal(VIEW_RE.test('a_b'), false, 'underscores are not in the contract');
  assert.equal(VIEW_RE.test('1abc'), false, 'and a name starts with a letter');
});

test('a client cannot grow the view map without bound', async () => {
  const { instance, calls } = collector();
  for (let i = 0; i < MAX_VIEWS; i += 1) assert.equal(instance.recordView(`v${i}`), true);
  assert.equal(instance.recordView('one-more'), false, 'a new name past the cap is dropped');
  assert.equal(instance.recordView('v0'), true, 'but an existing one keeps counting');
  await instance.flush();
  const views = JSON.parse(calls[0].init.body).topViews;
  assert.equal(views.length, TOP_VIEWS, 'the report carries the top 15 of them');
  assert.deepEqual(views[0], { view: 'v0', count: 2 });
});

test('with reporting off, the beacon is inert', () => {
  const instance = createCollector({ enabled: false, url: '', key: '' });
  assert.equal(instance.recordView('artists'), false);
  assert.deepEqual(instance.status().window.topViews, undefined);
  assert.equal(instance.status().window.pageViews, 0);
});

// ── Users: opt-in, because it names people ─────────────────────────────────

test('by default a report never names a user, even when views are reported', async () => {
  const { instance, calls } = collector({ resolveUser: async () => 'mushroom' });
  instance.recordView('artists', 'mushroom');
  hit(instance, { cookies: { device_token: 'tok' } });
  await instance.flush();
  const body = JSON.parse(calls[0].init.body);
  assert.equal('topUsers' in body, false, 'the default promise, enforced by a test');
  assert.equal(JSON.stringify(body).includes('mushroom'), false);
  assert.deepEqual(body.topViews, [{ view: 'artists', count: 1 }], 'views still count, anonymously');
});

test('with includeUsers on, requests and views are attributed', async () => {
  const { instance, calls } = collector({
    includeUsers: true,
    resolveUser: async (token) => (token === 'tok' ? 'mushroom' : null),
  });

  // First request misses the cache; attribution starts once the lookup lands.
  hit(instance, { cookies: { device_token: 'tok' } });
  await new Promise((r) => setTimeout(r, 10));
  hit(instance, { cookies: { device_token: 'tok' } });
  hit(instance, { cookies: { device_token: 'tok' } });
  instance.recordView('audiobooks', 'mushroom');
  await instance.flush();

  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.topUsers, [{ user: 'mushroom', requests: 2, views: 1 }],
    'two attributed requests (the first one preceded the lookup), one view');
});

test('a request with no session is counted but not attributed', async () => {
  const { instance, calls } = collector({ includeUsers: true, resolveUser: async () => 'mushroom' });
  hit(instance, {}); // no cookie at all
  await instance.flush();
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.requests, 1);
  assert.equal('topUsers' in body, false);
});

test('a resolver that fails cannot break a request or a report', async () => {
  const { instance, calls } = collector({
    includeUsers: true,
    resolveUser: async () => { throw new Error('database went away'); },
  });
  hit(instance, { cookies: { device_token: 'tok' } });
  await new Promise((r) => setTimeout(r, 10));
  hit(instance, { cookies: { device_token: 'tok' }, status: 200 });
  const out = await instance.flush();
  assert.equal(out.ok, true);
  assert.equal(JSON.parse(calls[0].init.body).requests, 2);
});

test('the session cache is bounded and keyed by a hash, not the token', async () => {
  const { instance } = collector({ includeUsers: true, resolveUser: async () => 'mushroom' });
  for (let i = 0; i < 3; i += 1) hit(instance, { cookies: { device_token: `tok-${i}` } });
  await new Promise((r) => setTimeout(r, 10));
  const status = instance.status();
  assert.equal(status.includeUsers, true);
  assert.equal(JSON.stringify(status).includes('tok-0'), false, 'no raw session token is held here');
});

// ── Referrers, from the beacon ─────────────────────────────────────────────

test('an arrival is attributed to a host, never a URL', async () => {
  const { instance, calls } = collector();
  const own = 'music.example.com';
  instance.recordView('dashboard', null, 'https://news.ycombinator.com/item?id=42&q=private', own);
  instance.recordView('artists', null, 'https://www.google.com/search?q=a+private+term', own);
  instance.recordView('playlists', null, 'music.example.com', own); // already inside
  instance.recordView('podcasts', null, '', own); // typed in, no referrer
  instance.recordView('audiobooks', null, 'not a url', own);
  await instance.flush();

  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual(body.topReferrers, [
    { host: 'direct', count: 2 },
    { host: 'google.com', count: 1 },
    { host: 'internal', count: 1 },
    { host: 'news.ycombinator.com', count: 1 },
  ]);
  const raw = JSON.stringify(body);
  assert.equal(raw.includes('private'), false, 'no path or query string survives');
  assert.equal(raw.includes('search?q='), false);
  assert.equal(raw.includes('www.'), false);
});

test('a referrer label is a hostname or a label, and nothing else', () => {
  assert.equal(referrerLabel('https://example.com/a/b?c=d', 'music.example.com'), 'example.com');
  assert.equal(referrerLabel('example.com', 'music.example.com'), 'example.com');
  assert.equal(referrerLabel('www.example.com', 'music.example.com'), 'example.com');
  assert.equal(referrerLabel('music.example.com', 'music.example.com'), 'internal');
  assert.equal(referrerLabel('not a url', 'music.example.com'), 'direct');
  assert.equal(referrerLabel('javascript:alert(1)', 'music.example.com'), 'direct');
  assert.equal(referrerLabel(undefined, 'music.example.com'), 'direct');
});

test('a window with no arrivals ships no referrers, rather than inventing one', async () => {
  const { instance, calls } = collector();
  hit(instance, { path: '/api/tracks' });
  await instance.flush();
  assert.equal('topReferrers' in JSON.parse(calls[0].init.body), false,
    'traffic with no screens is not an arrival');
});

test('the app version travels in the report when the caller knows it', async () => {
  const { instance, calls } = collector({ appVersion: '0.0.56' });
  hit(instance, {});
  await instance.flush();
  assert.equal(JSON.parse(calls[0].init.body).appVersion, '0.0.56');
});

test('a report from a caller that knows no version simply omits the field', async () => {
  const { instance, calls } = collector();
  await instance.flush();
  assert.equal('appVersion' in JSON.parse(calls[0].init.body), false,
    'additive field, so its absence must stay valid');
});

test('the console\'s own error text is what reaches the log', async () => {
  const { instance, logger } = collector({
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({
          error: 'missing metrics schema version — send it in the path (/api/v1/metrics/<app>) or the X-Spore-Metrics-Version header',
          supported: [1],
        }),
    }),
  });
  hit(instance, {});
  const out = await instance.flush();
  assert.equal(out.ok, false);
  const line = logger.lines.find((l) => l.startsWith('[metrics] report failed'));
  assert.match(line, /missing metrics schema version/, 'the actionable reason, not just "HTTP 400"');
  assert.match(line, /HTTP 400/);
});

test('a newer reporting schema on the console is mentioned once', async () => {
  const { instance, logger } = collector({
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: (h) => (h === 'x-spore-metrics-latest' ? '2' : null) },
      text: async () => '',
    }),
  });
  hit(instance, {});
  await instance.flush();
  hit(instance, {});
  await instance.flush();

  const notes = logger.lines.filter((l) => /reporting schema v2/.test(l));
  assert.equal(notes.length, 1, 'one line per process, not one per report');
  assert.match(notes[0], /speaks v1/);
});

test('an unreadable error body is not allowed to throw', async () => {
  const { instance } = collector({
    fetchImpl: async () => ({
      ok: false,
      status: 500,
      headers: { get: () => null },
      text: async () => { throw new Error('body already used'); },
    }),
  });
  hit(instance, {});
  const out = await instance.flush();
  assert.equal(out.ok, false);
});

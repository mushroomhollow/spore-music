const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const cookieParser = require('cookie-parser');
const { createCollector } = require('../lib/metricsCollector');
const createMetricsRouter = require('../modules/metrics/routes');

const KEY = 'test-key-not-a-real-one';

function quietLogger() {
  const lines = [];
  return { lines, log: (m) => lines.push(String(m)), warn: (m) => lines.push(String(m)) };
}

/**
 * The real router on a real socket, with the session lookup and the console
 * replaced. The beacon is an HTTP contract — 204, no body, no error surface — so
 * it is exercised over HTTP rather than by calling handlers.
 */
async function startApp({ enabled = true, resolveSession } = {}) {
  const calls = [];
  const logger = quietLogger();
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => '' };
  };
  const collector = createCollector({
    enabled,
    url: enabled ? 'http://console.test:4080/api/v1/metrics/music' : '',
    key: enabled ? KEY : '',
    logger,
    fetchImpl,
  });

  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.use(
    '/api/metrics',
    createMetricsRouter(collector, {
      resolveSession:
        resolveSession || (async (token) => (token === 'good' ? { username: 'mushroom' } : null)),
      logger,
    })
  );

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  return {
    base: `http://127.0.0.1:${port}`,
    collector,
    calls,
    logger,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function beacon(base, body, cookie) {
  return fetch(`${base}/api/metrics/view`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });
}

test('a signed-in screen change is recorded and the beacon answers 204', async () => {
  const app = await startApp();
  try {
    const res = await beacon(app.base, { view: 'artists' }, 'device_token=good');
    assert.equal(res.status, 204);
    assert.equal(await res.text(), '', 'a beacon carries nothing back');

    const out = await app.collector.flush();
    assert.equal(out.ok, true);
    assert.deepEqual(out.payload.topViews, [{ view: 'artists', count: 1 }]);
    assert.equal(out.payload.pageViews, 1);
  } finally {
    await app.close();
  }
});

test('an anonymous beacon is accepted and discarded', async () => {
  const app = await startApp();
  try {
    assert.equal((await beacon(app.base, { view: 'artists' })).status, 204);
    assert.equal((await beacon(app.base, { view: 'settings' }, 'device_token=expired')).status, 204);
    const out = await app.collector.flush();
    assert.equal('topViews' in out.payload, false, 'a bot cannot inflate the screen tally');
    assert.equal(out.payload.pageViews, 0);
  } finally {
    await app.close();
  }
});

test('an unrecognised screen name is not recorded', async () => {
  const app = await startApp();
  try {
    for (const body of [{ view: 'UPPER' }, { view: '/admin' }, { view: 'a b' }, {}, { view: 42 }]) {
      assert.equal((await beacon(app.base, body, 'device_token=good')).status, 204);
    }
    const out = await app.collector.flush();
    assert.equal('topViews' in out.payload, false);
  } finally {
    await app.close();
  }
});

test('the arrival host is reduced before it leaves', async () => {
  const app = await startApp();
  try {
    await beacon(
      app.base,
      { view: 'dashboard', referrer: 'https://news.example.org/story?q=secret-term' },
      'device_token=good'
    );
    const out = await app.collector.flush();
    assert.deepEqual(out.payload.topReferrers, [{ host: 'news.example.org', count: 1 }]);
    assert.equal(JSON.stringify(out.payload).includes('secret'), false);
  } finally {
    await app.close();
  }
});

test('with reporting off the beacon answers 204 and sends nothing', async () => {
  const app = await startApp({ enabled: false });
  try {
    assert.equal((await beacon(app.base, { view: 'artists' }, 'device_token=good')).status, 204);
    const out = await app.collector.flush();
    assert.equal(out.ok, false);
    assert.equal(app.calls.length, 0, 'the load-bearing assertion: no outbound call, ever');
  } finally {
    await app.close();
  }
});

test('a session lookup that fails cannot break the beacon', async () => {
  const app = await startApp({ resolveSession: async () => { throw new Error('database went away'); } });
  try {
    const res = await beacon(app.base, { view: 'artists' }, 'device_token=good');
    assert.equal(res.status, 204, 'telemetry never surfaces as an error');
    assert.match(app.logger.lines.join('\n'), /view beacon ignored/);
  } finally {
    await app.close();
  }
});

test('the beacon is rate limited per client', async () => {
  const app = await startApp();
  try {
    let last;
    for (let i = 0; i < 121; i += 1) {
      last = await beacon(app.base, { view: 'artists' }, 'device_token=good');
      if (i < 120) assert.equal(last.status, 204, `request ${i + 1} within the limit`);
    }
    assert.equal(last.status, 429, 'a client loop becomes a refusal, not traffic');
    const out = await app.collector.flush();
    assert.equal(out.payload.topViews[0].count, 120, 'and only what was accepted is counted');
  } finally {
    await app.close();
  }
});

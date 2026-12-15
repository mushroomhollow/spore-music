const rateLimit = require('express-rate-limit');

/**
 * The view beacon.
 *
 * The web app and the Android shell are one document with no URL routing: every
 * tab is the same page, so a path can only ever say "/". The only place that
 * knows which screen someone opened is the client, so it says so here, and the
 * server counts it — as `topViews`, and as this app's `pageViews`, because the
 * document itself is served by nginx and never reaches this process.
 *
 * Deliberately small and safe:
 *   - authenticated (the session cookie), because a screen someone opened is
 *     only meaningful when there is a someone — an anonymous beacon is accepted
 *     and discarded, so a bot cannot inflate the tally;
 *   - the view name is validated and capped by the collector, so this cannot be
 *     used as a free-text channel to the console;
 *   - the response is always 204 and carries nothing — a beacon that can fail
 *     loudly is a beacon that breaks a UI;
 *   - rate limited per client, so a loop in a client cannot turn into traffic.
 *
 * When reporting is switched off the collector ignores views entirely and this
 * endpoint answers 204 having done nothing. It is not a second data path: it
 * feeds the same in-memory window the report timer empties every minute.
 *
 * `resolveSession` and `identifyClient` are injectable so the route can be
 * exercised without a database, and so "who is this client" has exactly one
 * definition in the running server (the metrics collector's).
 */
function createMetricsRouter(collector, options = {}) {
  const logger = options.logger || console;
  const resolveSession =
    options.resolveSession || ((token) => require('../auth/service').findSession(token));
  const identifyClient = typeof options.identifyClient === 'function' ? options.identifyClient : null;

  const viewLimiter = rateLimit({
    windowMs: 60 * 1000,
    // A human changes screen a few times a minute; 120 is already generous.
    max: 120,
    standardHeaders: false,
    legacyHeaders: false,
    keyGenerator: (req) => {
      const id = (identifyClient && identifyClient(req)) || '';
      try {
        return rateLimit.ipKeyGenerator(id);
      } catch {
        return 'unknown';
      }
    },
    message: { error: 'Too many view reports.' },
  });

  const router = require('express').Router();

  router.post('/view', viewLimiter, async (req, res) => {
    try {
      const token = req.cookies && req.cookies.device_token;
      const session = token ? await resolveSession(token) : null;
      if (session) {
        // The session is resolved here anyway: hand it to the collector so the
        // next API request from this browser is attributed without another query.
        collector.noteUser(token, session.username);
        collector.recordView(
          req.body && req.body.view,
          session.username,
          req.body && req.body.referrer,
          req.headers && req.headers.host
        );
      }
    } catch (err) {
      // Never surface: telemetry must not be able to break a page.
      logger.warn(`[metrics] view beacon ignored: ${err.message}`);
    }
    return res.status(204).end();
  });

  return router;
}

module.exports = createMetricsRouter;

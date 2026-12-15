const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const path = require('path');
const config = require('./config');
const { version: appVersion } = require('../config/version');
const pool = require('./db/pool');
const logger = require('./lib/logger');
const { requireSession } = require('./modules/auth/middleware');
const { findSession } = require('./modules/auth/service');
const { resolveClientIp } = require('./lib/net');
const { createCollector } = require('./lib/metricsCollector');
const createMetricsRouter = require('./modules/metrics/routes');

const app = express();

// ── Usage reporting ───────────────────────────────────────────
// Inert (a passthrough, and no timer at all) unless the deployment configured a
// URL *and* a key and switched it on, so this costs one function call per
// request on every install that never opted in. Mounted before the routers so
// every request is seen; it only counts, it never answers one.
//
// `identifyClient` is the same trusted-proxy decision the session and blacklist
// code uses: forwarding headers are believed only from a peer in TRUSTED_PROXIES.
// Without that, every visit is the web container's address and `visitors` stays
// at 1 — the honest, useless number rather than a forgeable one.
//
// The collector and the beacon talk to a `log`/`warn` pair; this app's logger
// has levels. One adapter keeps telemetry in the same rotating file as the rest.
const metricsLogger = {
  log: (message) => logger.info(message),
  warn: (message) => logger.warn(message),
};

const metrics = createCollector({
  ...config.metrics,
  logger: metricsLogger,
  // Additive on the wire (the console ignores unknown fields), useful on its
  // dashboard: which app version produced a number.
  appVersion,
  identifyClient: (req) => resolveClientIp(req, config.trustedProxies),
  // Resolves a session cookie to a username, for metrics.includeUsers. The
  // collector calls this at most once per session per five minutes and counts
  // anonymously until it knows — a database query does not belong on every
  // request just to label a number.
  resolveUser: async (token) => {
    const session = await findSession(token);
    return session ? session.username : null;
  },
});

// ── Middleware ────────────────────────────────────────────────
// CORS is only mounted when an origin is configured: the shipped shapes serve
// the UI and the API from one origin, where no CORS headers are needed and an
// accidental wildcard would be the only thing gained.
if (config.corsOrigin) {
  app.use(cors({
    origin: config.corsOrigin,
    credentials: true,
  }));
}
app.use(express.json());
app.use(cookieParser(config.sessionSecret));

// Counting first, so it sees every request that reaches this process. It adds a
// `finish` listener and nothing else on the response path.
app.use(metrics.middleware);

// ── Load Portable Modules ────────────────────────────────────
// Each module exports { router, ... } mounted at its prefix.

// Auth module
const authRoutes = require('./modules/auth/routes');
app.use('/api/auth', authRoutes);

const aboutRoutes = require('./modules/about/routes');
const apkRoutes = require('./modules/apk/routes');
app.use('/api/about', aboutRoutes);
app.use('/api/apk', apkRoutes);
authRoutes.startSessionCleanup();

// Users module
const usersRoutes = require('./modules/users/routes');
app.use('/api/users', usersRoutes);

// Settings module
const settingsRoutes = require('./modules/settings/routes');
app.use('/api/auth', settingsRoutes); // /api/auth/preferences

// Access codes module
const accessCodeRoutes = require('./modules/access-codes/routes');
app.use('/api/access-codes', accessCodeRoutes);

// ── Themes Module ─────────────────────────────────────────────
const themesRoutes = require('./modules/themes/routes');
app.use('/api/themes', themesRoutes);

// ── Library Routes ──────────────────────────────────────────
const albumRoutes = require('./modules/library/routes/albums');
app.use('/api/albums', albumRoutes);

const artistRoutes = require('./modules/library/routes/artists');
app.use('/api/artists', artistRoutes);

const trackRoutes = require('./modules/library/routes/tracks');
app.use('/api/tracks', trackRoutes);

const libraryScanRoutes = require('./modules/library/routes/scan');
app.use('/api/library', libraryScanRoutes);

const searchRoutes = require('./modules/library/routes/search');
app.use('/api/search', searchRoutes);

const favoritesRoutes = require('./modules/library/routes/favorites');
app.use('/api/favorites', favoritesRoutes);

const streamRoutes = require('./modules/library/routes/stream');
app.use('/api/stream', streamRoutes);

// ── Image Routes ────────────────────────────────────────────
const imageRoutes = require('./modules/library/routes/images');
app.use('/api/images', imageRoutes);

// ── Playlist Routes ─────────────────────────────────────────
const playlistRoutes = require('./modules/playlists/routes');
app.use('/api/playlists', playlistRoutes);

// ── Podcast Routes ──────────────────────────────────────────
const podcastRoutes = require('./modules/podcasts/routes');
app.use('/api/podcasts', podcastRoutes);

// ── Audiobook Routes ─────────────────────────────────────────
const audiobookRoutes = require('./modules/audiobooks/routes');
app.use('/api/audiobooks', audiobookRoutes);

// ── First-run setup ─────────────────────────────────────────
// Mounted before the auth routes: a fresh install has to be claimable before
// anything else can be used.
const setupRoutes = require('./modules/setup/routes');
const { announceSetup } = require('./modules/setup/service');
app.use('/api/setup', setupRoutes);

// ── Usage reporting: the view beacon ────────────────────────
// The SPA has no router, so the client is the only thing that knows which screen
// was opened. This records it into the same per-minute window the report timer
// empties; with reporting off it answers 204 and does nothing.
app.use(
  '/api/metrics',
  createMetricsRouter(metrics, {
    resolveSession: findSession,
    identifyClient: (req) => resolveClientIp(req, config.trustedProxies),
    logger,
  })
);

// ── Health Check ─────────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', version: appVersion, env: config.env });
});

// ── Recently Played (mobile client shape) ────────────────────
// Per-user play history flattened into { id, type, name, artist_name,
// artist_id, has_cover_art, played_at } for the mobile dashboard.
app.get('/api/recent', requireSession, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 12, 1), 50);
    const result = await pool.query(
      `SELECT uph.item_type AS type, uph.item_id AS id, uph.played_at,
              COALESCE(al.title, pl.name, t.title) AS name,
              COALESCE(ar.name, tar.name) AS artist_name,
              COALESCE(al.artist_id, t.artist_id) AS artist_id,
              COALESCE(al.has_cover_art, tal.has_cover_art, FALSE) AS has_cover_art,
              t.album_id AS track_album_id
       FROM user_play_history uph
       LEFT JOIN albums al ON uph.item_type = 'album' AND al.id = uph.item_id
       LEFT JOIN artists ar ON ar.id = al.artist_id
       LEFT JOIN playlists pl ON uph.item_type = 'playlist' AND pl.id = uph.item_id
       LEFT JOIN tracks t ON uph.item_type = 'track' AND t.id = uph.item_id
       LEFT JOIN albums tal ON uph.item_type = 'track' AND tal.id = t.album_id
       LEFT JOIN artists tar ON uph.item_type = 'track' AND tar.id = t.artist_id
       WHERE uph.user_id = $1
       ORDER BY uph.played_at DESC
       LIMIT $2`,
      [req.session.user_id, limit]
    );
    res.json({ items: result.rows });
  } catch (error) {
    logger.error('[Recent] error', { message: error.message });
    res.status(500).json({ error: 'Failed to fetch recently played' });
  }
});

// ── Error Handler ────────────────────────────────────────────
app.use((err, req, res, next) => {
  logger.error('Unhandled error', { message: err && err.message, stack: err && err.stack });
  res.status(500).json({ error: 'Internal server error' });
});

// ── Start ────────────────────────────────────────────────────
app.listen(config.port, async () => {
  logger.info(`[Spore-Music] Server running on port ${config.port} (${config.env})`);
  // Starts the report timer, or logs why it is off. Never throws.
  metrics.start();
  try {
    // A fresh database has no account: print the one-time setup token (and
    // nothing else — there is no seeded admin any more).
    await announceSetup();
  } catch (err) {
    logger.error('[Setup] could not prepare first-run setup', { message: err.message });
  }
});

module.exports = app;

const express = require('express');
const cookieParser = require('cookie-parser');
const cors = require('cors');
const path = require('path');
const config = require('./config');
const { version: appVersion } = require('../config/version');
const pool = require('./db/pool');
const logger = require('./lib/logger');
const { requireSession } = require('./modules/auth/middleware');

const app = express();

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

// ── Load Portable Modules ────────────────────────────────────
// Each module exports { router, ... } mounted at its prefix.

// Auth module
const authRoutes = require('./modules/auth/routes');
app.use('/api/auth', authRoutes);

const aboutRoutes = require('./modules/about/routes');
app.use('/api/about', aboutRoutes);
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

// ── DB Backup (triggered by request activity) ───────────────
const backupScheduler = require('./modules/library/backupScheduler');
app.use(backupScheduler.middleware);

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
  try {
    // A fresh database has no account: print the one-time setup token (and
    // nothing else — there is no seeded admin any more).
    await announceSetup();
  } catch (err) {
    logger.error('[Setup] could not prepare first-run setup', { message: err.message });
  }
  backupScheduler.kickoff();
});

module.exports = app;

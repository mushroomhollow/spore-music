// ─── Settings Service ─────────────────────────────────────────────
// Data access for user preferences and settings.
// Uses the user_settings table with an extensible JSONB preferences column,
// plus a global app_settings table for admin-managed, all-user settings.

const pool = require('../../db/pool');
const config = require('../../config');

// Caches of the resolved library roots so hot paths (stream, images, delete)
// don't hit the DB on every request. Invalidated on update.
let musicRootCache = null;
let audiobookRootCache = null;
let podcastRootCache = null;

/**
 * Get preferences for a user. Creates default row if none exists.
 * @param {string} userId - UUID of the user
 * @returns {object} The user_settings row
 */
async function getPreferences(userId) {
  let result = await pool.query(
    'SELECT * FROM user_settings WHERE user_id = $1',
    [userId]
  );

  if (result.rows.length === 0) {
    result = await pool.query(
      `INSERT INTO user_settings (user_id) VALUES ($1)
       RETURNING *`,
      [userId]
    );
  }

  return result.rows[0];
}

/**
 * Update preferences for a user. Uses upsert (INSERT ON CONFLICT).
 * Accepts partial update — only provided fields are changed.
 * @param {string} userId - UUID of the user
 * @param {object} prefs - Partial preferences object
 * @returns {object} The updated user_settings row
 */
async function updatePreferences(userId, prefs) {
  // Build dynamic SET clause for provided fields
  const fields = [];
  const values = [userId];
  let paramIndex = 2;

  const validFields = ['music_path', 'playback_mode', 'audio_quality', 'theme', 'preferences'];

  for (const field of validFields) {
    if (prefs[field] !== undefined) {
      fields.push(`${field} = $${paramIndex++}`);
      values.push(prefs[field]);
    }
  }

  // Always update updated_at
  fields.push(`updated_at = NOW()`);

  if (fields.length === 1) {
    // Only updated_at — nothing to change
    return getPreferences(userId);
  }

  const result = await pool.query(
    `INSERT INTO user_settings (user_id) VALUES ($1)
     ON CONFLICT (user_id)
     DO UPDATE SET ${fields.join(', ')}
     RETURNING *`,
    values
  );

  return result.rows[0];
}

// ─── Global admin settings (app_settings key/value) ────────────────
// Each library — music, audiobooks, podcasts — is configured independently:
// its root path, whether its scan may search for missing external links, and
// whether its scan may override the metadata inside the files.
//
// Shape returned by getGlobalSettings():
//   {
//     default_music_path, audiobook_path, podcast_path, scan_batch_size,
//     music_auto_lookup_links,       music_override_metadata,
//     music_scan_new_files_only,
//     audiobooks_auto_lookup_links,  audiobooks_override_metadata,
//     podcasts_auto_lookup_links,    podcasts_override_metadata,
//   }

const GLOBAL_DEFAULTS = {
  default_music_path: () => config.defaultMusicPath,
  audiobook_path: () => config.audiobookPath,
  podcast_path: () => config.podcastPath,
  scan_batch_size: () => config.scanBatchSize || 50,
  music_auto_lookup_links: () => false,
  music_override_metadata: () => false,
  music_scan_new_files_only: () => false,
  audiobooks_auto_lookup_links: () => false,
  audiobooks_override_metadata: () => false,
  podcasts_auto_lookup_links: () => false,
  podcasts_override_metadata: () => false,
};

const NUMERIC_KEYS = new Set(['scan_batch_size']);
const BOOLEAN_KEYS = new Set([
  'music_auto_lookup_links', 'music_override_metadata', 'music_scan_new_files_only',
  'audiobooks_auto_lookup_links', 'audiobooks_override_metadata',
  'podcasts_auto_lookup_links', 'podcasts_override_metadata',
]);

/**
 * Get the global admin settings (shared by all users).
 * Falls back to env/config defaults when a key has not been stored yet.
 */
async function getGlobalSettings() {
  const r = await pool.query('SELECT key, value FROM app_settings');
  const stored = {};
  for (const row of r.rows) stored[row.key] = row.value;

  const out = {};
  for (const [key, fallback] of Object.entries(GLOBAL_DEFAULTS)) {
    const v = stored[key];
    out[key] = v === undefined || v === null ? fallback() : v;
  }
  out.scan_batch_size = Math.min(Math.max(parseInt(out.scan_batch_size, 10) || 50, 1), 500);
  return out;
}

/**
 * Upsert global admin settings. Accepts a partial update — only known keys
 * present in the payload are written.
 */
async function updateGlobalSettings(settings) {
  for (const [key, raw] of Object.entries(settings)) {
    if (!(key in GLOBAL_DEFAULTS) || raw === undefined) continue;

    let value;
    if (NUMERIC_KEYS.has(key)) {
      value = Math.min(Math.max(parseInt(raw, 10) || 50, 1), 500);
    } else if (BOOLEAN_KEYS.has(key)) {
      value = !!raw;
    } else {
      value = String(raw).trim();
    }

    await pool.query(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, JSON.stringify(value)]
    );

    if (key === 'default_music_path') musicRootCache = value;
    if (key === 'audiobook_path') audiobookRootCache = value;
    if (key === 'podcast_path') podcastRootCache = value;
  }
  return getGlobalSettings();
}

/**
 * The single source of truth for each library root across the whole app.
 * Reads the admin-set value, falling back to config. Cached in-process; callers
 * use these everywhere instead of config.*Path so a path set in Settings →
 * Library is honored consistently (scan, stream, images, delete).
 */
async function getMusicRoot() {
  if (musicRootCache !== null) return musicRootCache;
  musicRootCache = (await getGlobalSettings()).default_music_path;
  return musicRootCache;
}

async function getAudiobookRoot() {
  if (audiobookRootCache !== null) return audiobookRootCache;
  audiobookRootCache = (await getGlobalSettings()).audiobook_path;
  return audiobookRootCache;
}

async function getPodcastRoot() {
  if (podcastRootCache !== null) return podcastRootCache;
  podcastRootCache = (await getGlobalSettings()).podcast_path;
  return podcastRootCache;
}

/** Force the caches to refresh from the DB (e.g. after a boot-time seeding). */
function clearRootCaches() {
  musicRootCache = null;
  audiobookRootCache = null;
  podcastRootCache = null;
}

module.exports = {
  getPreferences,
  updatePreferences,
  getGlobalSettings,
  updateGlobalSettings,
  getMusicRoot,
  getAudiobookRoot,
  getPodcastRoot,
  clearRootCaches,
};
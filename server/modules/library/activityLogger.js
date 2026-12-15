// ─── Activity Logger ───────────────────────────────────────────
// Shared helpers for inserting user_play_history and activity_logs.
// Use these from route handlers instead of raw SQL.

const pool = require('../../db/pool');

/**
 * Record that a user played an album, playlist or track.
 *
 * Upserts by (user_id, item_type, item_id), so there is one row per item per user: a
 * replay moves the timestamp *and* adds to the count. Recency answers "what did I play
 * lately"; the count is what makes a "most played" sort possible at all.
 */
async function recordPlay(userId, itemType, itemId) {
  await pool.query(
    `INSERT INTO user_play_history (user_id, item_type, item_id, played_at, play_count)
     VALUES ($1, $2, $3, NOW(), 1)
     ON CONFLICT (user_id, item_type, item_id)
     DO UPDATE SET played_at = NOW(), play_count = user_play_history.play_count + 1`,
    [userId, itemType, itemId]
  );
}

/**
 * Log an admin action to the activity_logs table.
 *
 * @param {string}  userId     - The acting user's UUID (null for system actions)
 * @param {string}  action     - e.g. 'delete_artist', 'create_user', 'role_change'
 * @param {string}  [targetType] - 'artist', 'album', 'track', 'user', etc.
 * @param {string}  [targetId]   - UUID of the affected entity
 * @param {object}  [details]    - Lightweight JSON payload (names only, no arrays)
 */
async function logActivity(userId, action, targetType, targetId, details) {
  await pool.query(
    `INSERT INTO activity_logs (user_id, action, target_type, target_id, details)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, action, targetType || null, targetId || null, details ? JSON.stringify(details) : null]
  );
}

module.exports = { recordPlay, logActivity };

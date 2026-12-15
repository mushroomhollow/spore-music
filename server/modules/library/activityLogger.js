// ─── Activity Logger ───────────────────────────────────────────
// Shared helpers for inserting user_play_history and activity_logs.
// Use these from route handlers instead of raw SQL.

const pool = require('../../db/pool');

/**
 * Record that a user played an album or playlist.
 * Upserts by (user_id, item_type, item_id) so replay bumps the timestamp.
 */
async function recordPlay(userId, itemType, itemId) {
  await pool.query(
    `INSERT INTO user_play_history (user_id, item_type, item_id, played_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (user_id, item_type, item_id)
     DO UPDATE SET played_at = NOW()`,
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

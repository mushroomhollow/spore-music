// ─── Users Routes ─────────────────────────────────────────────────
// Admin endpoints for user management: listing, whitelist inspection,
// session management, and user settings updates.

const express = require('express');
const router = express.Router();
const pool = require('../../db/pool');
const { requireAdmin, requireSession } = require('../auth/middleware');
const { findSession } = require('../auth/service');

// ─── POST /api/users ─────────────────────────────────────────────
// Create a new user (admin only).
router.post('/', requireAdmin, async (req, res) => {
  try {
    const { username, display_name, password, role } = req.body;
    if (!username || !display_name || !password) {
      return res.status(400).json({ error: 'username, display_name, and password are required' });
    }
    if (password.length < 4) {
      return res.status(400).json({ error: 'Password must be at least 4 characters' });
    }

    const bcrypt = require('bcryptjs');
    const { createUser } = require('../auth/service');
    const passwordHash = bcrypt.hashSync(password, 10);
    const user = await createUser(username, display_name, passwordHash, role || 'member');

    console.log(`[Users] Created user ${user.username} (${user.role})`);
    require('../../modules/library/activityLogger').logActivity(req.session?.user_id, 'create_user', 'user', user.id, { username: user.username, role: user.role });
    res.json({ user });
  } catch (error) {
    if (error.code === '23505') {
      return res.status(409).json({ error: 'Username already exists' });
    }
    console.error('[Users] Create error:', error);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// ─── GET /api/users ───────────────────────────────────────────────
// List all users with metadata (admin only).
router.get('/', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, username, display_name, role, is_active, created_at, last_login
       FROM users
       ORDER BY username ASC`
    );

    res.json({ users: result.rows });
  } catch (error) {
    console.error('[Users] List error:', error);
    res.status(500).json({ error: 'Failed to list users' });
  }
});

// ─── GET /api/users/list ──────────────────────────────────────────
// List active users for dropdowns (any authenticated user).
router.get('/list', async (req, res) => {
  try {
    const deviceToken = req.cookies.device_token;
    if (!deviceToken) return res.status(401).json({ error: 'Not authenticated' });

    const session = await findSession(deviceToken);
    if (!session) return res.status(401).json({ error: 'Not authenticated' });

    const result = await pool.query(
      `SELECT id, username, display_name
       FROM users
       WHERE is_active = true AND id != $1
       ORDER BY username ASC`,
      [session.user_id]
    );

    res.json({ users: result.rows });
  } catch (error) {
    console.error('[Users] List active error:', error);
    res.status(500).json({ error: 'Failed to list users' });
  }
});

// ─── GET /api/users/:userId/whitelist ─────────────────────────────
// Get IP addresses, devices, and sessions for a user (admin only).
// Only ACTIVE (unexpired) sessions are shown — expired ones are irrelevant
// to the admin UI. Devices/IPs are joined through those active sessions.
router.get('/:userId/whitelist', requireAdmin, async (req, res) => {
  try {
    const { userId } = req.params;

    // IP addresses linked via ACTIVE sessions
    const ipResult = await pool.query(
      `SELECT DISTINCT ia.id, ia.ip, ia.whitelisted, ia.blacklisted, ia.notes, ia.create_date, ia.update_date
       FROM sessions s
       LEFT JOIN ip_addresses ia ON ia.id = s.ip_address_id
       WHERE s.user_id = $1 AND s.expire_date > NOW() AND ia.id IS NOT NULL`,
      [userId]
    );

    // Devices linked via ACTIVE sessions
    const deviceResult = await pool.query(
      `SELECT DISTINCT d.id, d.device_id, d.create_date
       FROM devices d
       JOIN sessions s ON s.device_id = d.id
       WHERE s.user_id = $1 AND s.expire_date > NOW()`,
      [userId]
    );

    // ACTIVE sessions for this user only
    const sessionResult = await pool.query(
      `SELECT s.id, s.token, s.create_date, s.expire_date,
              ia.ip, d.device_id
       FROM sessions s
       LEFT JOIN ip_addresses ia ON ia.id = s.ip_address_id
       LEFT JOIN devices d ON d.id = s.device_id
       WHERE s.user_id = $1 AND s.expire_date > NOW()
       ORDER BY s.create_date DESC`,
      [userId]
    );

    res.json({ ip_addresses: ipResult.rows, devices: deviceResult.rows, sessions: sessionResult.rows });
  } catch (error) {
    console.error('[Users] Whitelist error:', error);
    res.status(500).json({ error: 'Failed to fetch whitelist' });
  }
});

// ─── DELETE /api/users/whitelist ──────────────────────────────────
// Remove a whitelist entry by IP address (admin only).
router.delete('/whitelist', requireAdmin, async (req, res) => {
  try {
    const { ip } = req.body;
    if (!ip) return res.status(400).json({ error: 'IP is required' });

    const result = await pool.query(
      'UPDATE ip_addresses SET whitelisted = false, update_date = NOW() WHERE ip = $1',
      [ip]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'IP address not found' });
    }

    console.log(`[Users] Removed whitelist entry: ${ip}`);
    res.json({ success: true });
  } catch (error) {
    console.error('[Users] Whitelist delete error:', error);
    res.status(500).json({ error: 'Failed to delete whitelist entry' });
  }
});

// ─── DELETE /api/users/sessions/:id ───────────────────────────────
// Terminate a specific session by database ID (admin only).
router.delete('/sessions/:id', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM sessions WHERE id = $1',
      [req.params.id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Session not found' });
    }

    console.log(`[Users] Removed session ${req.params.id}`);
    res.json({ success: true });
  } catch (error) {
    console.error('[Users] Session delete error:', error);
    res.status(500).json({ error: 'Failed to delete session' });
  }
});

// ─── PUT /api/users/:userId/music-path ────────────────────────────
// Update user_settings.music_path for a user (admin only).
router.put('/:userId/music-path', requireAdmin, async (req, res) => {
  try {
    const { userId } = req.params;
    const { music_path } = req.body;

    if (!music_path) {
      return res.status(400).json({ error: 'music_path is required' });
    }

    const result = await pool.query(
      `INSERT INTO user_settings (user_id, music_path)
       VALUES ($1, $2)
       ON CONFLICT (user_id)
       DO UPDATE SET music_path = $2, updated_at = NOW()
       RETURNING user_id, music_path, updated_at`,
      [userId, music_path]
    );

    console.log(`[Users] Updated music_path for user ${userId}: ${music_path}`);
    res.json({ success: true, settings: result.rows[0] });
  } catch (error) {
    console.error('[Users] Update music path error:', error);
    res.status(500).json({ error: 'Failed to update music path' });
  }
});

// ─── PUT /api/users/:userId/role ─────────────────────────────────
// Update a user's role (admin only). Cannot change the 'admin' account.
router.put('/:userId/role', requireAdmin, async (req, res) => {
  try {
    const { userId } = req.params;
    const { role } = req.body;

    if (!role || !['admin', 'member'].includes(role)) {
      return res.status(400).json({ error: 'Role must be admin or member' });
    }

    // Prevent changing the root admin account
    const user = await pool.query('SELECT username, role FROM users WHERE id = $1', [userId]);
    if (user.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    if (user.rows[0].username === 'admin') {
      return res.status(403).json({ error: 'Cannot change the admin account role' });
    }

    const oldRole = user.rows[0].role;

    const result = await pool.query(
      'UPDATE users SET role = $1 WHERE id = $2 RETURNING id, username, role',
      [role, userId]
    );

    console.log(`[Users] Updated role for ${user.rows[0].username}: ${role}`);
    require('../../modules/library/activityLogger').logActivity(req.session?.user_id, 'role_change', 'user', userId, { username: user.rows[0].username, from: oldRole, to: role });
    res.json({ user: result.rows[0] });
  } catch (error) {
    console.error('[Users] Update role error:', error);
    res.status(500).json({ error: 'Failed to update role' });
  }
});

// ─── DELETE /api/users/:id ─────────────────────────────────────────
// Delete a user and clean up their sessions and IP whitelist entries.
// Cannot delete the root admin account.
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    // Prevent deleting the root admin account
    const user = await pool.query('SELECT username FROM users WHERE id = $1', [id]);
    if (user.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    if (user.rows[0].username === 'admin') {
      return res.status(403).json({ error: 'Cannot delete the admin account' });
    }

    // Clean up: delete sessions, then the user (cascade handles tracks, playlists, etc.)
    await pool.query('DELETE FROM sessions WHERE user_id = $1', [id]);
    await pool.query('DELETE FROM users WHERE id = $1', [id]);

    console.log(`[Users] Deleted user ${user.rows[0].username}`);
    require('../../modules/library/activityLogger').logActivity(req.session?.user_id, 'delete_user', 'user', id, { username: user.rows[0].username });
    res.json({ success: true });
  } catch (error) {
    console.error('[Users] Delete error:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// ─── GET /api/users/:userId/play-history ──────────────────────────
// Get the current user's recently played albums and playlists.
router.get('/:userId/play-history', requireSession, async (req, res) => {
  try {
    const { userId } = req.params;
    // Only allow viewing your own history
    if (userId !== req.session.user_id) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    const result = await pool.query(
      `SELECT uph.item_type, uph.item_id, uph.played_at,
              al.title AS album_title, al.artist_id, ar.name AS artist_name, al.has_cover_art,
              pl.name AS playlist_name,
              t.title AS track_title, t.album_id AS track_album_id,
              tal.has_cover_art AS track_album_has_cover, tar.name AS track_artist_name
       FROM user_play_history uph
       LEFT JOIN albums al ON uph.item_type = 'album' AND al.id = uph.item_id
       LEFT JOIN artists ar ON ar.id = al.artist_id
       LEFT JOIN playlists pl ON uph.item_type = 'playlist' AND pl.id = uph.item_id
       LEFT JOIN tracks t ON uph.item_type = 'track' AND t.id = uph.item_id
       LEFT JOIN albums tal ON uph.item_type = 'track' AND tal.id = t.album_id
       LEFT JOIN artists tar ON uph.item_type = 'track' AND tar.id = t.artist_id
       WHERE uph.user_id = $1
       ORDER BY uph.played_at DESC
       LIMIT 10`,
      [userId]
    );
    res.json({ items: result.rows });
  } catch (error) {
    console.error('[Users] Play history error:', error);
    res.status(500).json({ error: 'Failed to fetch play history' });
  }
});

module.exports = router;

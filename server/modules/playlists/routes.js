// ─── Playlists Routes ─────────────────────────────────────────
// Playlist CRUD — all scoped to authenticated user.

const express = require('express');
const router = express.Router();
const pool = require('../../db/pool');
const { requireSession } = require('../auth/middleware');

// ─── GET /api/playlists ───────────────────────────────────────
// List user's playlists, most recently updated first.
router.get('/', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, description, last_played_at, created_at, updated_at,
              CAST((SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlist_id = p.id) AS integer) AS track_count
       FROM playlists p
       WHERE user_id = $1
       ORDER BY last_played_at DESC NULLS LAST, updated_at DESC`,
      [req.session.user_id]
    );
    res.json({ playlists: result.rows });
  } catch (error) {
    console.error('[Playlists] List error:', error);
    res.status(500).json({ error: 'Failed to fetch playlists' });
  }
});

// ─── POST /api/playlists ──────────────────────────────────────
// Create a new playlist.
router.post('/', requireSession, async (req, res) => {
  try {
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Playlist name is required' });
    }
    const result = await pool.query(
      `INSERT INTO playlists (name, user_id)
       VALUES ($1, $2)
       RETURNING id, name, description, created_at, updated_at`,
      [name.trim(), req.session.user_id]
    );
    res.status(201).json({ playlist: result.rows[0] });
  } catch (error) {
    console.error('[Playlists] Create error:', error);
    res.status(500).json({ error: 'Failed to create playlist' });
  }
});

// ─── GET /api/playlists/:id ───────────────────────────────────
// Playlist detail with tracks.
router.get('/:id', requireSession, async (req, res) => {
  try {
    const playlistResult = await pool.query(
      `SELECT id, name, description, created_at, updated_at,
              CAST((SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlist_id = p.id) AS integer) AS track_count
       FROM playlists p
       WHERE id = $1 AND user_id = $2`,
      [req.params.id, req.session.user_id]
    );
    if (playlistResult.rows.length === 0) {
      return res.status(404).json({ error: 'Playlist not found' });
    }

    // The order is decided here, not in the client: shuffle=1 asks for a random one.
    const shuffle = ['1', 'true', 'yes'].includes(String(req.query.shuffle || '').toLowerCase());

    const tracksResult = await pool.query(
      `SELECT t.id, t.title,
              t.artist_id, ar.name AS artist_name,
              t.album_id, al.title AS album_title,
              t.track_number, t.disc_number,
              t.duration_seconds, t.file_format, t.relative_path,
              t.file_size, al.has_cover_art
       FROM playlist_tracks pt
       JOIN tracks t ON t.id = pt.track_id
       LEFT JOIN artists ar ON ar.id = t.artist_id
       LEFT JOIN albums al ON al.id = t.album_id
       WHERE pt.playlist_id = $1
       ORDER BY ${shuffle ? 'random()' : 'pt.position ASC'}`,
      [req.params.id]
    );

    res.json({
      playlist: playlistResult.rows[0],
      tracks: tracksResult.rows,
    });
  } catch (error) {
    console.error('[Playlists] Get error:', error);
    res.status(500).json({ error: 'Failed to fetch playlist' });
  }
});

// ─── PUT /api/playlists/:id ───────────────────────────────────
// Rename a playlist.
router.put('/:id', requireSession, async (req, res) => {
  try {
    const { name } = req.body;
    if (!name || !name.trim()) {
      return res.status(400).json({ error: 'Playlist name is required' });
    }
    const result = await pool.query(
      `UPDATE playlists SET name = $1, updated_at = NOW()
       WHERE id = $2 AND user_id = $3
       RETURNING id, name, description, created_at, updated_at`,
      [name.trim(), req.params.id, req.session.user_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Playlist not found' });
    }
    res.json({ playlist: result.rows[0] });
  } catch (error) {
    console.error('[Playlists] Update error:', error);
    res.status(500).json({ error: 'Failed to update playlist' });
  }
});

// ─── DELETE /api/playlists/:id ────────────────────────────────
// Delete a playlist.
router.delete('/:id', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      'DELETE FROM playlists WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.session.user_id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Playlist not found' });
    }
    res.json({ success: true });
  } catch (error) {
    console.error('[Playlists] Delete error:', error);
    res.status(500).json({ error: 'Failed to delete playlist' });
  }
});

// ─── POST /api/playlists/:id/tracks ───────────────────────────
// Add a track to a playlist.
router.post('/:id/tracks', requireSession, async (req, res) => {
  try {
    const { track_id } = req.body;
    if (!track_id) {
      return res.status(400).json({ error: 'track_id is required' });
    }

    // Verify track exists (tracks are global)
    const trackCheck = await pool.query(
      'SELECT id FROM tracks WHERE id = $1',
      [track_id]
    );
    if (trackCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Track not found' });
    }

    // Verify playlist belongs to this user
    const plCheck = await pool.query(
      'SELECT id FROM playlists WHERE id = $1 AND user_id = $2',
      [req.params.id, req.session.user_id]
    );
    if (plCheck.rows.length === 0) {
      return res.status(404).json({ error: 'Playlist not found' });
    }

    // Get next position
    const posResult = await pool.query(
      'SELECT COALESCE(MAX(position), 0) + 1 AS next_pos FROM playlist_tracks WHERE playlist_id = $1',
      [req.params.id]
    );
    const nextPos = posResult.rows[0].next_pos;

    await pool.query(
      `INSERT INTO playlist_tracks (playlist_id, track_id, position)
       VALUES ($1, $2, $3)
       ON CONFLICT (playlist_id, track_id) DO NOTHING`,
      [req.params.id, track_id, nextPos]
    );

    // Touch updated_at
    await pool.query(
      'UPDATE playlists SET updated_at = NOW() WHERE id = $1',
      [req.params.id]
    );

    res.json({ success: true });
  } catch (error) {
    console.error('[Playlists] Add track error:', error);
    res.status(500).json({ error: 'Failed to add track' });
  }
});

// ─── DELETE /api/playlists/:id/tracks/:trackId ────────────────
// Remove a track from a playlist.
router.delete('/:id/tracks/:trackId', requireSession, async (req, res) => {
  try {
    await pool.query(
      'DELETE FROM playlist_tracks WHERE playlist_id = $1 AND track_id = $2',
      [req.params.id, req.params.trackId]
    );

    // Touch updated_at
    await pool.query(
      'UPDATE playlists SET updated_at = NOW() WHERE id = $1',
      [req.params.id]
    );

    res.json({ success: true });
  } catch (error) {
    console.error('[Playlists] Remove track error:', error);
    res.status(500).json({ error: 'Failed to remove track' });
  }
});

// ─── POST /api/playlists/:id/play ─────────────────────────────
// Marks a playlist as played and records per-user play history.
router.post('/:id/play', requireSession, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.session.user_id;
    await Promise.all([
      pool.query('UPDATE playlists SET last_played_at = NOW() WHERE id = $1 AND user_id = $2', [id, userId]),
      require('../library/activityLogger').recordPlay(userId, 'playlist', id),
    ]);
    res.json({ success: true });
  } catch (error) {
    console.error('[Playlists] Play tracking error:', error);
    res.status(500).json({ error: 'Failed to track play' });
  }
});

module.exports = router;

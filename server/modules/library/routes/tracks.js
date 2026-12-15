// ─── Tracks Routes ────────────────────────────────────────────
// Tracks are per-user — all queries scoped to authenticated user.
// Joins artists/albums for derived display names.

const express = require('express');
const router = express.Router();
const pool = require('../../../db/pool');
const config = require('../../../config');
const { getMusicRoot } = require('../../settings/service');
const path = require('path');
const fs = require('fs');
const { requireSession } = require('../../auth/middleware');
const { deleteFileSafely } = require('../streamTracker');

// ─── GET /api/tracks ──────────────────────────────────────────
// Paginated list of tracks for the authenticated user.
// Query params: limit (default 50), offset (default 0),
//               album_id (optional UUID), artist_id (optional UUID),
//               shuffle (optional: 1/true — a random sample instead of a page).
// Order: title ASC, or random() when shuffle is asked for.
router.get('/', requireSession, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const { album_id, artist_id } = req.query;
    // A shuffle is a random sample of the whole library, not a page of it. Drawing
    // page offsets against the title-ordered list hands back alphabetical
    // neighbours, so the queue plays as one letter's worth of titles at a time —
    // which is what a shuffle must not sound like. Sorting by random() costs one
    // full sort of the track table per shuffle, only when the parameter is sent.
    const shuffle = ['1', 'true', 'yes'].includes(String(req.query.shuffle || '').toLowerCase());

    const conditions = [];
    const params = [];
    let paramIndex = 1;

    if (album_id) {
      conditions.push(`t.album_id = $${paramIndex++}`);
      params.push(album_id);
    }

    if (artist_id) {
      conditions.push(`t.artist_id = $${paramIndex++}`);
      params.push(artist_id);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countResult = await pool.query(
      `SELECT COUNT(*) FROM tracks t ${whereClause}`,
      params
    );
    const total = parseInt(countResult.rows[0].count, 10);

    const result = await pool.query(
      `SELECT t.id, t.title,
              t.artist_id, ar.name AS artist_name,
              t.album_id, al.title AS album_title, al.has_cover_art AS album_has_cover,
              t.duration_seconds, t.file_format, t.relative_path,
              t.file_size, t.disc_number, t.track_number, t.youtube_id, t.favorited_at,
              t.created_at, t.updated_at
       FROM tracks t
       LEFT JOIN artists ar ON ar.id = t.artist_id
       LEFT JOIN albums al ON al.id = t.album_id
       ${whereClause}
       ORDER BY ${shuffle ? 'random()' : 't.title ASC'}
       LIMIT $${paramIndex++} OFFSET $${paramIndex++}`,
      [...params, limit, offset]
    );

    res.json({
      tracks: result.rows,
      total,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    console.error('[Tracks] List error:', error);
    res.status(500).json({ error: 'Failed to fetch tracks' });
  }
});

// ─── POST /api/tracks/:id/manual-download ──────────────────────
// ─── GET /api/tracks/:id ──────────────────────────────────────
// Single track by id, scoped to authenticated user.
router.get('/:id', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT t.id, t.title,
              t.artist_id, ar.name AS artist_name,
              t.album_id, al.title AS album_title, al.has_cover_art AS album_has_cover,
              t.duration_seconds, t.file_format, t.relative_path,
              t.file_size, t.disc_number, t.track_number, t.youtube_id, t.favorited_at,
              t.created_at, t.updated_at
       FROM tracks t
       LEFT JOIN artists ar ON ar.id = t.artist_id
       LEFT JOIN albums al ON al.id = t.album_id
       WHERE t.id = $1`,
      [req.params.id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Track not found' });
    }

    res.json({ track: result.rows[0] });
  } catch (error) {
    console.error('[Tracks] Get error:', error);
    res.status(500).json({ error: 'Failed to fetch track' });
  }
});

// ─── POST /api/tracks/:id/play ──────────────────────────────────
// Record that a track was played individually.
router.post('/:id/play', requireSession, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.session.user_id;
    await require('../activityLogger').recordPlay(userId, 'track', id);
    res.json({ success: true });
  } catch (error) {
    console.error('[Tracks] Play tracking error:', error);
    res.status(500).json({ error: 'Failed to track play' });
  }
});

// ─── PUT /api/tracks/:id/favorite ───────────────────────────────
// Set or unset favorite. Body: { favorite: boolean }
router.put('/:id/favorite', requireSession, async (req, res) => {
  try {
    const { id } = req.params;
    const favorite = !!req.body.favorite;
    const result = await pool.query(
      `UPDATE tracks SET favorited_at = CASE WHEN $2 THEN NOW() ELSE NULL END
       WHERE id = $1 RETURNING id, favorited_at`,
      [id, favorite]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Track not found' });
    res.json({ track: result.rows[0] });
  } catch (error) {
    console.error('[Tracks] Favorite error:', error);
    res.status(500).json({ error: 'Failed to update favorite' });
  }
});

module.exports = router;

// ─── DELETE /api/tracks/:id ──────────────────────────────────────
// Deletes the physical file AND the track record from the database.
router.delete('/:id', requireSession, async (req, res) => {
  try {
    const { id } = req.params;

    const trackResult = await pool.query(
      'SELECT relative_path FROM tracks WHERE id = $1',
      [id]
    );
    if (trackResult.rows.length === 0)
      return res.status(404).json({ error: 'Track not found' });

    const { relative_path } = trackResult.rows[0];

    // Kill any active stream on this track before touching the file
    if (relative_path) {
      await deleteFileSafely('track:' + id, path.resolve(path.join(await getMusicRoot(), relative_path)));
    }

    // Delete track record from database
    await pool.query('DELETE FROM tracks WHERE id = $1', [id]);

    // Log activity
    require('../activityLogger').logActivity(req.session.user_id, 'delete_track', 'track', id, {});

    res.json({ success: true, message: 'Track deleted from database and file removed.' });
  } catch (error) {
    console.error('[Tracks] Delete error:', error);
    res.status(500).json({ error: 'Failed to delete track' });
  }
});

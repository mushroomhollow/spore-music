// ─── Albums Routes ────────────────────────────────────────────
// Albums are global (not owned by any user).
// All routes require authentication.

const express = require('express');
const router = express.Router();
const pool = require('../../../db/pool');
const { requireSession } = require('../../auth/middleware');
const { getMusicRoot } = require('../../settings/service');
const { destroyStreams } = require('../streamTracker');
const refHttp = require('../referenceLinkRoutes');

// ─── GET /api/albums ──────────────────────────────────────────
// Paginated list of all albums.
// Query params: limit (default 50), offset (default 0), artist_id (optional UUID).
//   sort=recent → order by last_played_at DESC, otherwise year DESC, title ASC.
router.get('/', requireSession, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const { artist_id } = req.query;

    const conditions = [];
    const params = [];
    let paramIndex = 1;

    if (artist_id) {
      conditions.push(`a.artist_id = $${paramIndex++}`);
      params.push(artist_id);
    }

    const whereClause = conditions.length > 0 ? 'WHERE ' + conditions.join(' AND ') : '';

    const countResult = await pool.query(
      `SELECT COUNT(*) FROM albums a ${whereClause}`,
      params
    );
    const total = parseInt(countResult.rows[0].count, 10);

    const result = await pool.query(
      `SELECT a.id, a.title, a.artist_id, ar.name AS artist_name,
              a.year, a.has_cover_art, a.cover_art_path, a.last_played_at, a.favorited_at, a.created_at
       FROM albums a
       LEFT JOIN artists ar ON ar.id = a.artist_id
       ${whereClause}
       ORDER BY ${req.query.sort === 'recent' ? 'a.last_played_at DESC NULLS LAST, a.title ASC' : 'a.year DESC NULLS LAST, a.title ASC'}
       LIMIT $${paramIndex++} OFFSET $${paramIndex++}`,
      [...params, limit, offset]
    );

    res.json({
      albums: result.rows,
      total,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    console.error('[Albums] List error:', error);
    res.status(500).json({ error: 'Failed to fetch albums' });
  }
});

// ─── GET /api/albums/:id ──────────────────────────────────────
// Single album with track_count and external links.
router.get('/:id', requireSession, async (req, res) => {
  try {
    const { id } = req.params;

    const result = await pool.query(
      `SELECT a.id, a.title, a.artist_id, ar.name AS artist_name,
              a.year, a.has_cover_art, a.cover_art_path, a.favorited_at, a.created_at,
              CAST((SELECT COUNT(*) FROM tracks t WHERE t.album_id = a.id) AS integer) AS track_count
       FROM albums a
       LEFT JOIN artists ar ON ar.id = a.artist_id
       WHERE a.id = $1`,
      [id]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Album not found' });
    }

    const externalResult = await pool.query(
      'SELECT source, external_id, url FROM album_external_ids WHERE album_id = $1 ORDER BY source',
      [id]
    );

    res.json({ album: result.rows[0], external_links: externalResult.rows });
  } catch (error) {
    console.error('[Albums] Get error:', error);
    res.status(500).json({ error: 'Failed to fetch album' });
  }
});

// ─── POST /api/albums/:id/play ───────────────────────────────
// Marks an album as played and records per-user play history.
router.post('/:id/play', requireSession, async (req, res) => {
  try {
    const { id } = req.params;
    const userId = req.session.user_id;
    await Promise.all([
      pool.query('UPDATE albums SET last_played_at = NOW() WHERE id = $1', [id]),
      require('../activityLogger').recordPlay(userId, 'album', id),
    ]);
    res.json({ success: true });
  } catch (error) {
    console.error('[Albums] Play tracking error:', error);
    res.status(500).json({ error: 'Failed to track play' });
  }
});

// ─── PUT /api/albums/:id/favorite ─────────────────────────────
// Set or unset favorite. Body: { favorite: boolean }
router.put('/:id/favorite', requireSession, async (req, res) => {
  try {
    const { id } = req.params;
    const favorite = !!req.body.favorite;
    const result = await pool.query(
      `UPDATE albums SET favorited_at = CASE WHEN $2 THEN NOW() ELSE NULL END
       WHERE id = $1 RETURNING id, favorited_at`,
      [id, favorite]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Album not found' });
    res.json({ album: result.rows[0] });
  } catch (error) {
    console.error('[Albums] Favorite error:', error);
    res.status(500).json({ error: 'Failed to update favorite' });
  }
});

// ─── External link (Deezer) ────────────────────────────────────
// POST   /api/albums/:id/external-id  { url }
// DELETE /api/albums/:id/external-id?source=Deezer
router.post('/:id/external-id', requireSession, refHttp.add('album'));
router.delete('/:id/external-id', requireSession, refHttp.remove('album'));

// ─── DELETE /api/albums/:id ────────────────────────────────────
// Deletes an album, its tracks (and files), and external links.
router.delete('/:id', requireSession, async (req, res) => {
  try {
    const { id } = req.params;

    // Delete physical files for tracks that have them
    const tracks = await pool.query(
      'SELECT id, relative_path FROM tracks WHERE album_id = $1 AND relative_path IS NOT NULL',
      [id]
    );
    const fs = require('fs');
    const path = require('path');
    // Kill any active streams on this album's tracks first
    if (destroyStreams(tracks.rows.map(t => 'track:' + t.id)) > 0) {
      await new Promise(r => setTimeout(r, 1200)); // let CIFS handles close
    }
    for (const t of tracks.rows) {
      const fp = path.join(await getMusicRoot(), t.relative_path);
      try { fs.unlinkSync(fp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }

    // Delete tracks (external links cascade with the album row)
    await pool.query('DELETE FROM tracks WHERE album_id = $1', [id]);

    // Get album info for directory cleanup BEFORE deleting the album record
    const albumInfo = await pool.query(
      'SELECT a.title, ar.name AS artist FROM albums a JOIN artists ar ON ar.id = a.artist_id WHERE a.id = $1',
      [id]
    );

    // Delete album record
    await pool.query('DELETE FROM albums WHERE id = $1', [id]);

    // Remove album directory from NAS (retry until gone)
    if (albumInfo.rows.length > 0) {
      const albumFolder = albumInfo.rows[0].title.replace(/[<>:"\/\\|?*]/g, '').trim();
      const artistFolder = albumInfo.rows[0].artist;
      const albumDir = path.join(await getMusicRoot(), artistFolder, albumFolder);
      for (let retry = 0; retry < 5; retry++) {
        try {
          const coverPath = path.join(albumDir, 'cover.jpg');
          try { fs.unlinkSync(coverPath); } catch (e) { if (e.code !== 'ENOENT') throw e; }
          fs.rmSync(albumDir, { recursive: true, force: true });
          if (!fs.existsSync(albumDir)) break;
        } catch (e) { /* ignore */ }
        await new Promise(r => setTimeout(r, 200));
      }
    }

    // Log activity
    if (albumInfo.rows.length > 0) {
      require('../activityLogger').logActivity(req.session.user_id, 'delete_album', 'album', id, { title: albumInfo.rows[0].title, artist: albumInfo.rows[0].artist });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Albums] Delete error:', error);
    res.status(500).json({ error: 'Failed to delete album' });
  }
});

module.exports = router;
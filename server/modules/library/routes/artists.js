// ─── Artists Routes ───────────────────────────────────────────
// Artists are global (not owned by any user).
// All routes require authentication.

const express = require('express');
const router = express.Router();
const pool = require('../../../db/pool');
const { requireSession } = require('../../auth/middleware');
const { destroyStreams } = require('../streamTracker');
const { getMusicRoot } = require('../../settings/service');
const refHttp = require('../referenceLinkRoutes');

// ─── GET /api/artists ─────────────────────────────────────────
// Paginated list of all artists.
// Query params: limit (default 50), offset (default 0).
// Order: name ASC.
router.get('/', requireSession, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    const countResult = await pool.query('SELECT COUNT(*) FROM artists');
    const total = parseInt(countResult.rows[0].count, 10);

    const result = await pool.query(
      `SELECT a.id, a.name, a.has_cover_art,
              CAST(COUNT(DISTINCT al.id) AS integer) AS album_count,
              CAST(COUNT(t.id) AS integer) AS track_count,
              CAST(COALESCE(SUM(CASE WHEN t.relative_path IS NULL THEN 1 ELSE 0 END), 0) AS integer) AS missing_tracks
       FROM artists a
       LEFT JOIN albums al ON al.artist_id = a.id
       LEFT JOIN tracks t ON t.album_id = al.id
       GROUP BY a.id, a.name, a.has_cover_art
       ORDER BY a.name ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    res.json({
      artists: result.rows,
      total,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    console.error('[Artists] List error:', error);
    res.status(500).json({ error: 'Failed to fetch artists' });
  }
});

// ─── GET /api/artists/:id ─────────────────────────────────────
// Single artist with their albums and external links.
router.get('/:id', requireSession, async (req, res) => {
  try {
    const { id } = req.params;

    const artistResult = await pool.query(
      'SELECT id, name, has_cover_art FROM artists WHERE id = $1',
      [id]
    );

    if (artistResult.rows.length === 0) {
      return res.status(404).json({ error: 'Artist not found' });
    }

    const artist = artistResult.rows[0];

    const albumCountResult = await pool.query(
      'SELECT COUNT(*) FROM albums WHERE artist_id = $1',
      [id]
    );

    const albumsResult = await pool.query(
      `SELECT a.id, a.title, a.artist_id, ar.name AS artist_name,
              a.year, a.has_cover_art, a.cover_art_path, a.favorited_at, a.created_at,
              CAST((SELECT COUNT(*) FROM tracks t WHERE t.album_id = a.id) AS integer) AS track_count,
              CAST((SELECT COUNT(*) FROM tracks t WHERE t.album_id = a.id AND t.relative_path IS NULL) AS integer) AS missing_tracks
       FROM albums a
       LEFT JOIN artists ar ON ar.id = a.artist_id
       WHERE a.artist_id = $1
       ORDER BY a.year DESC NULLS LAST, a.title ASC`,
      [id]
    );

    const aliasesResult = await pool.query(
      'SELECT alias FROM artist_aliases WHERE artist_id = $1 ORDER BY alias',
      [id]
    );

    const externalResult = await pool.query(
      'SELECT source, external_id, label, url FROM artist_external_ids WHERE artist_id = $1 ORDER BY source, label',
      [id]
    );

    res.json({
      artist: {
        id: artist.id,
        name: artist.name,
        has_cover_art: artist.has_cover_art,
        album_count: parseInt(albumCountResult.rows[0].count, 10),
        aliases: aliasesResult.rows.map(r => r.alias),
        external_links: externalResult.rows,
      },
      albums: albumsResult.rows,
    });
  } catch (error) {
    console.error('[Artists] Get error:', error);
    res.status(500).json({ error: 'Failed to fetch artist' });
  }
});

// ─── External link (Deezer) ────────────────────────────────────
// POST   /api/artists/:id/external-id  { url }
// DELETE /api/artists/:id/external-id?source=Deezer
router.post('/:id/external-id', requireSession, refHttp.add('artist'));
router.delete('/:id/external-id', requireSession, refHttp.remove('artist'));

// ─── POST /api/artists/:id/alias ──────────────────────────────
// Adds an alias to an artist.
// Body: { alias: "Some Other Name" }
router.post('/:id/alias', requireSession, async (req, res) => {
  try {
    const { id } = req.params;
    const { alias } = req.body;
    if (!alias || !alias.trim()) {
      return res.status(400).json({ error: 'Alias is required' });
    }
    const result = await pool.query(
      'INSERT INTO artist_aliases (artist_id, alias) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING alias',
      [id, alias.trim()]
    );
    if (result.rows.length === 0) {
      return res.status(409).json({ error: 'Alias already exists' });
    }
    res.json({ alias: result.rows[0].alias });
  } catch (error) {
    console.error('[Artists] Alias add error:', error);
    res.status(500).json({ error: 'Failed to add alias' });
  }
});

// ─── DELETE /api/artists/:id/alias ─────────────────────────────
// Removes an alias from an artist.
// Query param: alias
router.delete('/:id/alias', requireSession, async (req, res) => {
  try {
    const { id } = req.params;
    const { alias } = req.query;
    if (!alias) return res.status(400).json({ error: 'Alias is required' });
    await pool.query(
      'DELETE FROM artist_aliases WHERE artist_id = $1 AND alias = $2',
      [id, alias]
    );
    res.json({ success: true });
  } catch (error) {
    console.error('[Artists] Alias delete error:', error);
    res.status(500).json({ error: 'Failed to delete alias' });
  }
});

// ─── DELETE /api/artists/:id ────────────────────────────────────
// Deletes artist: physical files first, then DB records.
router.delete('/:id', requireSession, async (req, res) => {
  try {
    const { id } = req.params;
    const fs = require('fs');
    const path = require('path');

    // 1. Delete physical track files
    const tracks = await pool.query(
      'SELECT id, relative_path FROM tracks WHERE artist_id = $1 AND relative_path IS NOT NULL',
      [id]
    );
    // Kill any active streams on this artist's tracks first
    if (destroyStreams(tracks.rows.map(t => 'track:' + t.id)) > 0) {
      await new Promise(r => setTimeout(r, 1200)); // let CIFS handles close
    }
    for (const t of tracks.rows) {
      const fp = path.join(await getMusicRoot(), t.relative_path);
      try { fs.unlinkSync(fp); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }

    // 2. Delete artist folder from NAS
    const artistRow = await pool.query('SELECT name FROM artists WHERE id = $1', [id]);
    if (artistRow.rows.length > 0) {
      const artistDir = path.join(await getMusicRoot(), artistRow.rows[0].name);
      try { fs.rmdirSync(artistDir, { recursive: true }); } catch (e) { /* ignore */ }
    }

    // 3. Delete DB records (links cascade with their parent rows)
    await pool.query('DELETE FROM tracks WHERE artist_id = $1', [id]);
    await pool.query('DELETE FROM albums WHERE artist_id = $1', [id]);
    await pool.query('DELETE FROM artists WHERE id = $1', [id]);

    // Log activity
    if (artistRow.rows.length > 0) {
      require('../activityLogger').logActivity(req.session.user_id, 'delete_artist', 'artist', id, { name: artistRow.rows[0].name });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Artists] Delete error:', error);
    res.status(500).json({ error: 'Failed to delete artist' });
  }
});

module.exports = router;
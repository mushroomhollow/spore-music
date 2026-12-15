// ─── Favorites Routes ──────────────────────────────────────────
// Global favorites — favorited albums and tracks (no user scoping,
// matching the global albums/tracks data model).

const express = require('express');
const router = express.Router();
const pool = require('../../../db/pool');
const { requireSession } = require('../../auth/middleware');

// ─── GET /api/favorites ───────────────────────────────────────
// Favorited albums + tracks, most recently favorited first.
router.get('/', requireSession, async (req, res) => {
  try {
    const albums = await pool.query(
      `SELECT a.id, a.title, a.artist_id, ar.name AS artist_name,
              a.year, a.has_cover_art, a.favorited_at
       FROM albums a LEFT JOIN artists ar ON ar.id = a.artist_id
       WHERE a.favorited_at IS NOT NULL
       ORDER BY a.favorited_at DESC`
    );
    const tracks = await pool.query(
      `SELECT t.id, t.title, t.artist_id, ar.name AS artist_name,
              t.album_id, al.title AS album_title, al.has_cover_art AS album_has_cover,
              t.favorited_at
       FROM tracks t
       LEFT JOIN artists ar ON ar.id = t.artist_id
       LEFT JOIN albums al ON al.id = t.album_id
       WHERE t.favorited_at IS NOT NULL
       ORDER BY t.favorited_at DESC`
    );
    res.json({ albums: albums.rows, tracks: tracks.rows });
  } catch (error) {
    console.error('[Favorites] error:', error);
    res.status(500).json({ error: 'Failed to fetch favorites' });
  }
});

module.exports = router;

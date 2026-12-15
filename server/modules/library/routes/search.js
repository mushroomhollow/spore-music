// ─── Search Routes ────────────────────────────────────────────
// Unified search across artists (global), tracks (per-user), albums (global).
// Priority: artist name → track title → album title.

const express = require('express');
const router = express.Router();
const pool = require('../../../db/pool');
const { requireSession } = require('../../auth/middleware');

// ─── GET /api/search ──────────────────────────────────────────
// Query params: q (required), limit (default 50), offset (default 0).
router.get('/', requireSession, async (req, res) => {
  try {
    const { q } = req.query;

    if (!q || q.trim().length === 0) {
      return res.status(400).json({ error: 'Query parameter q is required' });
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const userId = req.session.user_id;
    const pattern = `%${q.trim()}%`;

    const result = await pool.query(
      `SELECT * FROM (
        -- Artist name matches (priority 1 — global)
        SELECT
          1 AS priority,
          'artist' AS type,
          id,
          name AS title,
          NULL::text AS subtitle
        FROM artists
        WHERE name ILIKE $1

        UNION ALL

        -- Track title matches (priority 2 — per-user)
        SELECT
          2 AS priority,
          'track' AS type,
          t.id,
          t.title,
          COALESCE(ar.name, '?') || ' · ' || COALESCE(al.title, '?') AS subtitle
        FROM tracks t
        LEFT JOIN artists ar ON ar.id = t.artist_id
        LEFT JOIN albums al ON al.id = t.album_id
        WHERE t.user_id = $2 AND t.title ILIKE $1

        UNION ALL

        -- Album title matches (priority 3 — global)
        SELECT
          3 AS priority,
          'album' AS type,
          a.id,
          a.title,
          COALESCE(ar.name, '?') AS subtitle
        FROM albums a
        LEFT JOIN artists ar ON ar.id = a.artist_id
        WHERE a.title ILIKE $1

        UNION ALL

        -- Playlist name matches (priority 4 — per-user)
        SELECT
          4 AS priority,
          'playlist' AS type,
          p.id,
          p.name AS title,
          CAST(COUNT(pt.track_id) AS text) AS subtitle
        FROM playlists p
        LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id
        WHERE p.user_id = $2 AND p.name ILIKE $1
        GROUP BY p.id, p.name
      ) AS results
      ORDER BY priority ASC, title ASC
      LIMIT $3 OFFSET $4`,
      [pattern, userId, limit, offset]
    );

    const countResult = await pool.query(
      `SELECT COUNT(*) AS total FROM (
        SELECT id FROM artists WHERE name ILIKE $1
        UNION ALL
        SELECT t.id FROM tracks t WHERE t.user_id = $2 AND t.title ILIKE $1
        UNION ALL
        SELECT a.id FROM albums a WHERE a.title ILIKE $1
        UNION ALL
        SELECT p.id FROM playlists p WHERE p.user_id = $2 AND p.name ILIKE $1
      ) AS all_results`,
      [pattern, userId]
    );
    const total = parseInt(countResult.rows[0].total, 10);

    res.json({
      results: result.rows,
      total,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    console.error('[Search] Error:', error);
    res.status(500).json({ error: 'Search failed' });
  }
});

module.exports = router;

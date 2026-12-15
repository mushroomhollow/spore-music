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
// Query params: limit (default 50), offset (default 0),
//               sort: name (default) | releases | plays | random,
//               filter: all (default) | has_audio | no_audio.
// Order: name ASC unless a sort is asked for.
router.get('/', requireSession, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const sort = String(req.query.sort || 'name').toLowerCase();
    const filter = String(req.query.filter || 'all').toLowerCase();
    // A random order the queue can reproduce. random() draws a *different* permutation
    // in every query, so a list sorted by it and a queue built by it were two unrelated
    // orders — the list looked random and played alphabetically. With a seed, both order
    // by the same hash of (seed, artist id), so Play plays the order on screen.
    const seed = String(req.query.seed || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 32);

    // "Playable" is about files, not rows: an artist can have albums and track rows
    // whose relative_path is null — a folder scanned without a readable file — and
    // nothing there can be played. That is the distinction the filter selects on.
    const playable = 'COUNT(t.id) FILTER (WHERE t.relative_path IS NOT NULL)';
    const having =
      filter === 'no_audio' ? `HAVING ${playable} = 0` :
      filter === 'has_audio' ? `HAVING ${playable} > 0` : '';

    // Albums carry only a year, so "newest release" is the artist's latest year.
    const orderBy = {
      releases: 'latest_release DESC, a.name ASC',
      plays: 'play_count DESC, a.name ASC',
      // Seeded: stable across queries and requests, so the queue can match the list.
      // Unseeded: a fresh permutation per request (paging it is meaningless anyway).
      random: seed ? `md5('${seed}' || a.id::text)` : 'random()',
      name: 'a.name ASC',
    }[sort] || 'a.name ASC';

    const grouping = `FROM artists a
       LEFT JOIN albums al ON al.artist_id = a.id
       LEFT JOIN tracks t ON t.album_id = al.id
       GROUP BY a.id`;

    const countResult = await pool.query(
      `SELECT COUNT(*) FROM (SELECT a.id ${grouping} ${having}) counted`,
      []
    );
    const total = parseInt(countResult.rows[0].count, 10);

    const result = await pool.query(
      `SELECT a.id, a.name, a.has_cover_art,
              CAST(COUNT(DISTINCT al.id) AS integer) AS album_count,
              CAST(COUNT(t.id) AS integer) AS track_count,
              CAST(COALESCE(SUM(CASE WHEN t.relative_path IS NULL THEN 1 ELSE 0 END), 0) AS integer) AS missing_tracks,
              CAST(COALESCE(MAX(al.year), 0) AS integer) AS latest_release,
              CAST(COALESCE(MAX(pc.plays), 0) AS integer) AS play_count
       FROM artists a
       LEFT JOIN albums al ON al.artist_id = a.id
       LEFT JOIN tracks t ON t.album_id = al.id
       LEFT JOIN (
              SELECT t2.artist_id, SUM(uph.play_count) AS plays
              FROM user_play_history uph
              JOIN tracks t2 ON t2.id = uph.item_id AND uph.item_type = 'track'
              WHERE uph.user_id = $3
              GROUP BY t2.artist_id
       ) pc ON pc.artist_id = a.id
       GROUP BY a.id, a.name, a.has_cover_art
       ${having}
       ORDER BY ${orderBy}
       LIMIT $1 OFFSET $2`,
      [limit, offset, req.session.user_id]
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

// ─── GET /api/artists/queue ───────────────────────────────────
// Every playable track in the library, in the order the artist list is sorted:
// artist first, then that artist's albums newest-first, then disc/track.
//
// This exists so "Play all" on the All Artists screen plays the list the user is
// looking at rather than a title-ordered page of it. shuffle=1 draws the same set in
// random order. Registered before /:id, which would otherwise swallow "queue".
//
// Capped at QUEUE_MAX: a whole library is not something to hand over as one JSON body
// in every case, and 5000 tracks is far more than a listening session.
const QUEUE_MAX = 5000;

router.get('/queue', requireSession, async (req, res) => {
  try {
    const sort = String(req.query.sort || 'name').toLowerCase();
    const filter = String(req.query.filter || 'all').toLowerCase();
    const shuffle = ['1', 'true', 'yes'].includes(String(req.query.shuffle || '').toLowerCase());
    // A random order the queue can reproduce. random() draws a *different* permutation
    // in every query, so a list sorted by it and a queue built by it were two unrelated
    // orders — the list looked random and played alphabetically. With a seed, both order
    // by the same hash of (seed, artist id), so Play plays the order on screen.
    const seed = String(req.query.seed || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 32);

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || QUEUE_MAX, 1), QUEUE_MAX);

    // Aliases inside the CTE are spelled out (alb / trk) rather than t2/al: the shipped
    // version of this query joined `tracks t2` but filtered on `t.album_id`, a table that
    // is not in scope there, and every call returned 500. One alias per scope, named so a
    // cross-scope reference is obvious rather than plausible.
    const playable = 'COUNT(trk.id) FILTER (WHERE trk.relative_path IS NOT NULL)';
    const having =
      filter === 'no_audio' ? `HAVING ${playable} = 0` :
      filter === 'has_audio' ? `HAVING ${playable} > 0` : '';

    // Every sort the list offers has an answer here. `random` was missing, so a random
    // list played alphabetically: the list endpoint randomised and the queue fell back
    // to name, and the two disagreed about what "the order you are looking at" means.
    // Random *artists*, not random tracks — inside each artist the album and disc order
    // stands, which is what the Shuffle button is for.
    const artistOrder = {
      releases: 'ar.latest_release DESC, ar.name ASC',
      plays: 'ar.play_count DESC, ar.name ASC',
      // Same expression as the list, so the same seed yields the same artist order.
      random: seed ? `md5('${seed}' || ar.id::text)` : 'ar.artist_rank ASC',
      name: 'ar.name ASC',
    }[sort] || 'ar.name ASC';

    const orderBy = shuffle
      ? 'random()'
      : `${artistOrder}, al.year DESC NULLS LAST, al.title ASC, t.disc_number ASC NULLS LAST, t.track_number ASC NULLS LAST`;

    const result = await pool.query(
      `WITH artists_ranked AS (
         SELECT a.id, a.name,
                CAST(COALESCE(MAX(alb.year), 0) AS integer) AS latest_release,
                CAST(COALESCE(MAX(plays.plays), 0) AS integer) AS play_count,
                -- One value per artist, because the query is grouped by artist: a
                -- random *artist* order, not a random track order.
                random() AS artist_rank
         FROM artists a
         LEFT JOIN albums alb ON alb.artist_id = a.id
         LEFT JOIN tracks trk ON trk.album_id = alb.id
         LEFT JOIN (
                SELECT played.artist_id, SUM(uph.play_count) AS plays
                FROM user_play_history uph
                JOIN tracks played ON played.id = uph.item_id AND uph.item_type = 'track'
                WHERE uph.user_id = $1
                GROUP BY played.artist_id
         ) plays ON plays.artist_id = a.id
         GROUP BY a.id, a.name
         ${having}
       )
       SELECT t.id, t.title, t.artist_id, ar.name AS artist_name,
              t.album_id, al.title AS album_title, al.has_cover_art AS album_has_cover,
              t.duration_seconds, t.relative_path, t.track_number, t.disc_number
       FROM tracks t
       JOIN artists_ranked ar ON ar.id = t.artist_id
       LEFT JOIN albums al ON al.id = t.album_id
       WHERE t.relative_path IS NOT NULL
       ORDER BY ${orderBy}
       LIMIT $2`,
      [req.session.user_id, limit]
    );

    res.json({
      tracks: result.rows,
      total: result.rows.length,
      limited: result.rows.length >= limit,
    });
  } catch (error) {
    console.error('[Artists] Queue error:', error);
    res.status(500).json({ error: 'Failed to build the queue' });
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
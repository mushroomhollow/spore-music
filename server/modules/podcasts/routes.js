// ─── Podcasts Routes ─────────────────────────────────────────
// Podcasts are global (not owned by any user).
// Each podcast has a NAS folder under config.podcastPath,
// named after the podcast (special characters filtered at add).
// Episodes are ingested by dropping files into the Unsorted folder
// and running the scan (see scanJob/unsortedImport).
// All routes require authentication; writes require admin.

const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const pool = require('../../db/pool');
const config = require('../../config');
const { requireSession, requireAdmin } = require('../auth/middleware');
const { destroyStreams, deleteFileSafely } = require('../library/streamTracker');
const refHttp = require('../library/referenceLinkRoutes');

// ─── GET /api/podcasts ────────────────────────────────────────
// Paginated list of all podcasts with episode counts.
// Query params: limit (default 50), offset (default 0).
// Order: name ASC.
router.get('/', requireSession, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    const countResult = await pool.query('SELECT COUNT(*) FROM podcasts');
    const total = parseInt(countResult.rows[0].count, 10);

    const result = await pool.query(
      `SELECT p.id, p.name, p.has_cover_art, p.created_at,
              CAST(COUNT(pe.id) AS integer) AS episode_count
       FROM podcasts p
       LEFT JOIN podcast_episodes pe ON pe.podcast_id = p.id
       GROUP BY p.id, p.name, p.has_cover_art, p.created_at
       ORDER BY p.name ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    res.json({
      podcasts: result.rows,
      total,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    console.error('[Podcasts] List error:', error);
    res.status(500).json({ error: 'Failed to fetch podcasts' });
  }
});

// ─── External link (Audible) ──────────────────────────────────
// POST   /api/podcasts/:id/external-id  { url }
// DELETE /api/podcasts/:id/external-id?source=Audible
router.post('/:id/external-id', requireSession, refHttp.add('podcast'));
router.delete('/:id/external-id', requireSession, refHttp.remove('podcast'));

// ─── GET /api/podcasts/:id ────────────────────────────────────
// Single podcast with its episodes (newest first) and the
// requesting user's saved listening progress per episode.
router.get('/:id', requireSession, async (req, res) => {
  try {
    const { id } = req.params;

    const podcastResult = await pool.query(
      'SELECT id, name, has_cover_art FROM podcasts WHERE id = $1',
      [id]
    );

    if (podcastResult.rows.length === 0) {
      return res.status(404).json({ error: 'Podcast not found' });
    }

    const podcast = podcastResult.rows[0];

    const episodeCountResult = await pool.query(
      'SELECT COUNT(*) FROM podcast_episodes WHERE podcast_id = $1',
      [id]
    );

    const episodesResult = await pool.query(
      `SELECT pe.id, pe.title, pe.episode_number, pe.published_at, pe.duration_seconds,
              pe.relative_path IS NOT NULL AS has_file,
              pp.position_seconds, pp.updated_at AS progress_updated_at
       FROM podcast_episodes pe
       LEFT JOIN podcast_playback_progress pp
              ON pp.episode_id = pe.id AND pp.user_id = $2
       WHERE pe.podcast_id = $1
       ORDER BY pe.published_at DESC NULLS LAST, pe.episode_number DESC NULLS LAST, pe.title ASC`,
      [id, req.session.user_id]
    );

    const externalResult = await pool.query(
      'SELECT source, external_id, url FROM podcast_external_ids WHERE podcast_id = $1 ORDER BY source',
      [id]
    );

    res.json({
      podcast: {
        id: podcast.id,
        name: podcast.name,
        has_cover_art: podcast.has_cover_art,
        episode_count: parseInt(episodeCountResult.rows[0].count, 10),
        external_links: externalResult.rows,
      },
      episodes: episodesResult.rows.map(ep => ({
        ...ep,
        has_file: !!ep.has_file,
        position_seconds: ep.position_seconds ?? 0,
        stream_url: `/api/stream/podcast/${ep.id}`,
        progress_url: `/api/podcasts/episodes/${ep.id}/progress`,
      })),
    });
  } catch (error) {
    console.error('[Podcasts] Get error:', error);
    res.status(500).json({ error: 'Failed to fetch podcast' });
  }
});

// ─── PUT /api/podcasts/episodes/:episodeId/progress ───────────
// Upserts the requesting user's listening position for an episode.
router.put('/episodes/:episodeId/progress', requireSession, async (req, res) => {
  try {
    const { episodeId } = req.params;
    let position = parseInt(req.body?.position_seconds, 10);
    let duration = parseInt(req.body?.duration_seconds, 10);
    if (isNaN(position) || position < 0) position = 0;
    if (isNaN(duration) || duration < 0) duration = null;

    await pool.query(
      `INSERT INTO podcast_playback_progress (user_id, episode_id, position_seconds, duration_seconds, updated_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id, episode_id)
       DO UPDATE SET position_seconds = $3, duration_seconds = $4, updated_at = NOW()`,
      [req.session.user_id, episodeId, position, duration]
    );

    res.json({ success: true });
  } catch (error) {
    console.error('[Podcasts] Progress error:', error);
    res.status(500).json({ error: 'Failed to save progress' });
  }
});

// ─── DELETE /api/podcasts/episodes/:episodeId ──────────────────
// Deletes a single episode: audio file first, then the DB row
// (playback progress cascades via FK).
router.delete('/episodes/:episodeId', requireSession, requireAdmin, async (req, res) => {
  try {
    const { episodeId } = req.params;
    const row = await pool.query(
      'SELECT podcast_id, relative_path, title FROM podcast_episodes WHERE id = $1',
      [episodeId]
    );
    if (row.rows.length === 0) return res.status(404).json({ error: 'Episode not found' });
    const { relative_path, title } = row.rows[0];

    if (relative_path) {
      await deleteFileSafely('episode:' + episodeId, path.join(config.podcastPath, relative_path));
    }
    await pool.query('DELETE FROM podcast_episodes WHERE id = $1', [episodeId]);
    res.json({ success: true, title });
  } catch (error) {
    console.error('[Podcasts] Episode delete error:', error);
    res.status(500).json({ error: 'Failed to delete episode' });
  }
});

// ─── DELETE /api/podcasts/:id ─────────────────────────────────
// Deletes podcast: NAS folder + files first, then DB records
// (episodes cascade via FK).
router.delete('/:id', requireSession, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    // Kill any active streams on this podcast's episodes before deleting files
    const episodeIds = await pool.query('SELECT id FROM podcast_episodes WHERE podcast_id = $1', [id]);
    if (destroyStreams(episodeIds.rows.map(e => 'episode:' + e.id)) > 0) {
      await new Promise(r => setTimeout(r, 1200)); // let CIFS handles close
    }

    // 1. Remove NAS folder (and any episode files inside)
    const podcastRow = await pool.query('SELECT name FROM podcasts WHERE id = $1', [id]);
    if (podcastRow.rows.length > 0) {
      const podcastDir = path.join(config.podcastPath, podcastRow.rows[0].name);
      try { fs.rmSync(podcastDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }

    // 2. Delete DB records (files gone first, episodes cascade)
    await pool.query('DELETE FROM podcasts WHERE id = $1', [id]);

    // Log activity
    if (podcastRow.rows.length > 0) {
      require('../library/activityLogger').logActivity(
        req.session.user_id, 'delete_podcast', 'podcast', id,
        { name: podcastRow.rows[0].name }
      );
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Podcasts] Delete error:', error);
    res.status(500).json({ error: 'Failed to delete podcast' });
  }
});

module.exports = router;

// ─── Stream Routes ────────────────────────────────────────────
// Audio streaming endpoint with Range header support.
// All routes scoped to the authenticated user via requireSession.

const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const pool = require('../../../db/pool');
const config = require('../../../config');
const { getMusicRoot } = require('../../settings/service');
const { trackStream } = require('../streamTracker');
const { requireSession } = require('../../auth/middleware');

// Content-Type mapping by file extension
const MIME_TYPES = {
  flac: 'audio/flac',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  m4b: 'audio/mp4',
  aac: 'audio/mp4',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  opus: 'audio/ogg',
};

/**
 * Parse a Range header value like "bytes=0-1023".
 * Returns { start, end } or null if invalid.
 */
function parseRangeHeader(rangeHeader, fileSize) {
  if (!rangeHeader) return null;

  const match = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
  if (!match) return null;

  let start = parseInt(match[1], 10);
  let end = match[2] !== '' ? parseInt(match[2], 10) : fileSize - 1;

  // Clamp bounds
  if (start >= fileSize) return null;
  if (end >= fileSize) end = fileSize - 1;
  if (start > end) return null;

  return { start, end };
}

// ─── GET /api/stream/podcast/:episodeId ───────────────────────
// Stream a podcast episode by ID. Supports HTTP Range requests.
// Path: <podcastPath>/<podcast name>/<episode relative_path>.
// MUST be registered before /:trackId (route order).
router.get('/podcast/:episodeId', requireSession, async (req, res) => {
  try {
    const { episodeId } = req.params;
    const episodeResult = await pool.query(
      `SELECT pe.id, pe.title, pe.relative_path, pe.file_format, pe.file_size, p.name AS podcast_name
       FROM podcast_episodes pe
       JOIN podcasts p ON p.id = pe.podcast_id
       WHERE pe.id = $1`,
      [episodeId]
    );

    if (episodeResult.rows.length === 0) {
      return res.status(404).json({ error: 'Episode not found' });
    }

    const episode = episodeResult.rows[0];

    if (!episode.relative_path) {
      return res.status(404).json({ error: 'Episode has no file' });
    }

    // relative_path already includes the podcast folder (<name>/<file>)
    const fullPath = path.resolve(path.join(config.podcastPath, episode.relative_path));

    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      return res.status(404).json({ error: 'File not found on disk' });
    }

    const fileSize = stat.size;
    const contentType = MIME_TYPES[episode.file_format] || 'application/octet-stream';

    const range = parseRangeHeader(req.headers.range, fileSize);

    if (range) {
      const chunkSize = range.end - range.start + 1;

      res.writeHead(206, {
        'Content-Range': `bytes ${range.start}-${range.end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
      });

      const stream = fs.createReadStream(fullPath, {
        start: range.start,
        end: range.end,
      });

      trackStream('episode:' + episodeId, res, stream);
      stream.pipe(res);
      stream.on('error', (err) => {
        console.error('[Stream] Read error:', err);
        res.destroy(err);
      });
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
      });

      const stream = fs.createReadStream(fullPath);
      trackStream('episode:' + episodeId, res, stream);
      stream.pipe(res);
      stream.on('error', (err) => {
        console.error('[Stream] Read error:', err);
        res.destroy(err);
      });
    }
  } catch (error) {
    console.error('[Stream] Error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Stream failed' });
    }
  }
});

// ─── GET /api/stream/book/:fileId ───────────────────────────
// Stream a book file by ID. Supports HTTP Range requests.
// Path: <audiobookPath>/<author>/[<series>/]<book>/<file> —
// relative_path ALREADY includes every folder segment (never
// re-join author/series/book names).
// MUST be registered before /:trackId (route order).
router.get('/book/:fileId', requireSession, async (req, res) => {
  try {
    const { fileId } = req.params;
    const fileResult = await pool.query(
      'SELECT id, title, relative_path, file_format, file_size FROM book_files WHERE id = $1',
      [fileId]
    );

    if (fileResult.rows.length === 0) {
      return res.status(404).json({ error: 'Book file not found' });
    }

    const file = fileResult.rows[0];

    if (!file.relative_path) {
      return res.status(404).json({ error: 'Book file has no file' });
    }

    const fullPath = path.resolve(path.join(config.audiobookPath, file.relative_path));

    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      return res.status(404).json({ error: 'File not found on disk' });
    }

    const fileSize = stat.size;
    const contentType = MIME_TYPES[file.file_format] || 'application/octet-stream';

    const range = parseRangeHeader(req.headers.range, fileSize);

    if (range) {
      const chunkSize = range.end - range.start + 1;

      res.writeHead(206, {
        'Content-Range': `bytes ${range.start}-${range.end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
      });

      const stream = fs.createReadStream(fullPath, {
        start: range.start,
        end: range.end,
      });

      trackStream('book:' + fileId, res, stream);
      stream.pipe(res);
      stream.on('error', (err) => {
        console.error('[Stream] Read error:', err);
        res.destroy(err);
      });
    } else {
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
      });

      const stream = fs.createReadStream(fullPath);
      trackStream('book:' + fileId, res, stream);
      stream.pipe(res);
      stream.on('error', (err) => {
        console.error('[Stream] Read error:', err);
        res.destroy(err);
      });
    }
  } catch (error) {
    console.error('[Stream] Error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Stream failed' });
    }
  }
});

// ─── GET /api/stream/:trackId ─────────────────────────────────
// Stream an audio track by ID. Supports HTTP Range requests for
// seeking and partial content delivery.
router.get('/:trackId', requireSession, async (req, res) => {
  try {
    const { trackId } = req.params;
    // Look up track by id (no user scope — tracks are global)
    const trackResult = await pool.query(
      'SELECT id, title, relative_path, file_format, file_size FROM tracks WHERE id = $1',
      [trackId]
    );

    if (trackResult.rows.length === 0) {
      return res.status(404).json({ error: 'Track not found' });
    }

    const track = trackResult.rows[0];

    // Use the admin-set default music root (per-user paths are deprecated)
    const musicPath = await getMusicRoot();

    if (!musicPath) {
      return res.status(404).json({ error: 'Music path not configured' });
    }

    if (!track.relative_path) {
      return res.status(404).json({ error: 'Track has no file' });
    }

    // Resolve full file path
    const fullPath = path.resolve(path.join(musicPath, track.relative_path));

    // Check file exists and get size
    let stat;
    try {
      stat = fs.statSync(fullPath);
    } catch {
      return res.status(404).json({ error: 'File not found on disk' });
    }

    const fileSize = stat.size;
    const contentType = MIME_TYPES[track.file_format] || 'application/octet-stream';

    // Parse Range header
    const range = parseRangeHeader(req.headers.range, fileSize);

    if (range) {
      // Partial content response (206)
      const chunkSize = range.end - range.start + 1;

      res.writeHead(206, {
        'Content-Range': `bytes ${range.start}-${range.end}/${fileSize}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': contentType,
        'Cache-Control': 'no-cache',
      });

      const stream = fs.createReadStream(fullPath, {
        start: range.start,
        end: range.end,
      });

      trackStream('track:' + trackId, res, stream);
      stream.pipe(res);
      stream.on('error', (err) => {
        console.error('[Stream] Read error:', err);
        res.destroy(err);
      });
    } else {
      // Full file response (200)
      res.writeHead(200, {
        'Content-Length': fileSize,
        'Content-Type': contentType,
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
      });

      const stream = fs.createReadStream(fullPath);
      trackStream('track:' + trackId, res, stream);
      stream.pipe(res);
      stream.on('error', (err) => {
        console.error('[Stream] Read error:', err);
        res.destroy(err);
      });
    }
  } catch (error) {
    console.error('[Stream] Error:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Stream failed' });
    }
  }
});

module.exports = router;

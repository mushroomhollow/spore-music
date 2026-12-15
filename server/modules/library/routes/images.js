// ─── Image Routes ──────────────────────────────────────────────
// Serves artist and album cover images from the NAS.

const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const pool = require('../../../db/pool');
const { getMusicRoot, getAudiobookRoot, getPodcastRoot } = require('../../settings/service');
const { requireSession } = require('../../auth/middleware');

// ─── GET /api/images/artist/:id ────────────────────────────────
// Serves the artist cover image. Returns 404 if no image.
router.get('/artist/:id', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT cover_art_path FROM artists WHERE id = $1 AND cover_art_path IS NOT NULL',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No cover image' });
    }

    // Resolve relative path against the global default music root
    const musicPath = await getMusicRoot();

    const filePath = path.join(musicPath, result.rows[0].cover_art_path);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    const ext = path.extname(filePath).toLowerCase();
    const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif' };
    res.type(mimeMap[ext] || 'image/jpeg');
    res.sendFile(filePath);
  } catch (error) {
    console.error('[Images] Error:', error);
    res.status(500).json({ error: 'Failed to serve image' });
  }
});

// ─── GET /api/images/podcast/:id ──────────────────────────────
// Serves the podcast cover image from the podcast NAS folder.
router.get('/podcast/:id', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT cover_art_path FROM podcasts WHERE id = $1 AND cover_art_path IS NOT NULL AND has_cover_art = TRUE',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No cover image' });
    }

    const filePath = path.join(await getPodcastRoot(), result.rows[0].cover_art_path);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    const ext = path.extname(filePath).toLowerCase();
    const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif' };
    res.type(mimeMap[ext] || 'image/jpeg');
    res.sendFile(filePath);
  } catch (error) {
    console.error('[Images] Podcast error:', error);
    res.status(500).json({ error: 'Failed to serve podcast image' });
  }
});

// ─── GET /api/images/author/:id ───────────────────────────────
// Serves the author cover image from the audiobook NAS root.
router.get('/author/:id', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT cover_art_path FROM authors WHERE id = $1 AND cover_art_path IS NOT NULL AND has_cover_art = TRUE',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No cover image' });
    }

    const filePath = path.join(await getAudiobookRoot(), result.rows[0].cover_art_path);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    const ext = path.extname(filePath).toLowerCase();
    const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif' };
    res.type(mimeMap[ext] || 'image/jpeg');
    res.sendFile(filePath);
  } catch (error) {
    console.error('[Images] Author error:', error);
    res.status(500).json({ error: 'Failed to serve author image' });
  }
});

// ─── GET /api/images/series/:id ───────────────────────────────
// Serves the series cover image from the audiobook NAS root.
router.get('/series/:id', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT cover_art_path FROM book_series WHERE id = $1 AND cover_art_path IS NOT NULL AND has_cover_art = TRUE',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No cover image' });
    }

    const filePath = path.join(await getAudiobookRoot(), result.rows[0].cover_art_path);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    const ext = path.extname(filePath).toLowerCase();
    const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif' };
    res.type(mimeMap[ext] || 'image/jpeg');
    res.sendFile(filePath);
  } catch (error) {
    console.error('[Images] Series error:', error);
    res.status(500).json({ error: 'Failed to serve series image' });
  }
});

// ─── GET /api/images/book/:id ─────────────────────────────────
// Serves the book cover image from the audiobook NAS root.
router.get('/book/:id', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT cover_art_path FROM books WHERE id = $1 AND cover_art_path IS NOT NULL AND has_cover_art = TRUE',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No cover image' });
    }

    const filePath = path.join(await getAudiobookRoot(), result.rows[0].cover_art_path);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    const ext = path.extname(filePath).toLowerCase();
    const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif' };
    res.type(mimeMap[ext] || 'image/jpeg');
    res.sendFile(filePath);
  } catch (error) {
    console.error('[Images] Book error:', error);
    res.status(500).json({ error: 'Failed to serve book image' });
  }
});

module.exports = router;

// ─── GET /api/images/album/:id ─────────────────────────────────
// Serves the album cover image. Returns 404 if no image.
router.get('/album/:id', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT cover_art_path FROM albums WHERE id = $1 AND cover_art_path IS NOT NULL AND has_cover_art = TRUE',
      [req.params.id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No cover image' });
    }

    // Resolve relative path against the global default music root
    const musicPath = await getMusicRoot();

    const filePath = path.join(musicPath, result.rows[0].cover_art_path);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    const ext = path.extname(filePath).toLowerCase();
    const mimeMap = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif' };
    res.type(mimeMap[ext] || 'image/jpeg');
    res.sendFile(filePath);
  } catch (error) {
    console.error('[Images] Album error:', error);
    res.status(500).json({ error: 'Failed to serve album image' });
  }
});

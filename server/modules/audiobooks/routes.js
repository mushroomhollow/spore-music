// ─── Audiobooks Routes ─────────────────────────────────────────
// Authors, series, books, and book files are global (not owned by
// any user). Every book has its own NAS folder under
// the audiobook root:  <Author>/<Book>/<files>
// Series membership (book_series, books.series_id/series_position)
// is tracked in the DATABASE ONLY — it never affects the filesystem
// or the UI. Names are sanitized at add time (special characters
// filtered). All routes require authentication; writes require admin.

const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const pool = require('../../db/pool');
const { requireSession, requireAdmin } = require('../auth/middleware');
const { destroyStreams, deleteFileSafely, sweepSambaTemps } = require('../library/streamTracker');
const { sanitizeName, parseSeriesPosition } = require('./sanitize');
const refHttp = require('../library/referenceLinkRoutes');
const { getAudiobookRoot } = require('../settings/service');

// ─── GET /api/audiobooks ───────────────────────────────────────
// Paginated list of all authors with book + series counts.
// Query params: limit (default 50), offset (default 0). Order: name ASC.
router.get('/', requireSession, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 500);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

    const countResult = await pool.query('SELECT COUNT(*) FROM authors');
    const total = parseInt(countResult.rows[0].count, 10);

    const result = await pool.query(
      `SELECT a.id, a.name, a.has_cover_art, a.created_at,
              CAST(COUNT(DISTINCT b.id) AS integer) AS book_count,
              CAST(COUNT(DISTINCT s.id) AS integer) AS series_count
       FROM authors a
       LEFT JOIN books b ON b.author_id = a.id
       LEFT JOIN book_series s ON s.author_id = a.id
       GROUP BY a.id, a.name, a.has_cover_art, a.created_at
       ORDER BY a.name ASC
       LIMIT $1 OFFSET $2`,
      [limit, offset]
    );

    res.json({
      authors: result.rows,
      total,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    console.error('[Audiobooks] List error:', error);
    res.status(500).json({ error: 'Failed to fetch authors' });
  }
});

// ─── GET /api/audiobooks/recently-played ───────────────────────
// Books the requesting user has started but not finished, most
// recently listened first. Powers the Audiobooks page's own
// Recently Played section. Literal route — keep before any /:id.
router.get('/recently-played', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT b.id AS book_id, b.title AS book_title, b.year, b.series_position,
              b.has_cover_art, b.cover_art_path,
              a.id AS author_id, a.name AS author_name, a.has_cover_art AS author_has_cover_art,
              s.id AS series_id, s.title AS series_title, s.has_cover_art AS series_has_cover_art,
              p.position_seconds, p.total_position_seconds, p.duration_seconds, p.updated_at
       FROM book_playback_progress p
       JOIN books b ON b.id = p.book_id
       JOIN authors a ON a.id = b.author_id
       LEFT JOIN book_series s ON s.id = b.series_id
       WHERE p.user_id = $1
         AND p.total_position_seconds > 0
         AND (p.duration_seconds IS NULL OR p.total_position_seconds < p.duration_seconds - 10)
       ORDER BY p.updated_at DESC
       LIMIT 12`,
      [req.session.user_id]
    );

    res.json({
      books: result.rows.map(r => ({
        id: r.book_id,
        title: r.book_title,
        year: r.year,
        series_position: r.series_position,
        has_cover_art: r.has_cover_art,
        cover_art_path: r.cover_art_path,
        author_id: r.author_id,
        author_name: r.author_name,
        author_has_cover_art: r.author_has_cover_art,
        series_id: r.series_id,
        series_title: r.series_title,
        series_has_cover_art: r.series_has_cover_art,
        progress: {
          position_seconds: r.position_seconds,
          total_position_seconds: r.total_position_seconds,
          duration_seconds: r.duration_seconds,
          updated_at: r.updated_at,
        },
      })),
    });
  } catch (error) {
    console.error('[Audiobooks] Recently played error:', error);
    res.status(500).json({ error: 'Failed to fetch recently played books' });
  }
});

// ─── GET /api/audiobooks/authors/:id ───────────────────────────
// Single author with ALL its books (flat list — series membership is
// tracked in the DB but not surfaced in the UI or filesystem).
router.get('/authors/:id', requireSession, async (req, res) => {
  try {
    const { id } = req.params;
    const authorResult = await pool.query(
      'SELECT id, name, has_cover_art FROM authors WHERE id = $1',
      [id]
    );
    if (authorResult.rows.length === 0) {
      return res.status(404).json({ error: 'Author not found' });
    }
    const author = authorResult.rows[0];

    const booksResult = await pool.query(
      `SELECT b.id, b.title, b.series_position, b.year, b.has_cover_art,
              CAST(COUNT(bf.id) AS integer) AS file_count
       FROM books b
       LEFT JOIN book_files bf ON bf.book_id = b.id
       WHERE b.author_id = $1
       GROUP BY b.id, b.title, b.series_position, b.year, b.has_cover_art
       ORDER BY b.title ASC`,
      [id]
    );

    const externalResult = await pool.query(
      'SELECT source, external_id, url FROM author_external_ids WHERE author_id = $1 ORDER BY source',
      [id]
    );

    res.json({
      author: { ...author, book_count: booksResult.rows.length, external_links: externalResult.rows },
      books: booksResult.rows,
    });
  } catch (error) {
    console.error('[Audiobooks] Author detail error:', error);
    res.status(500).json({ error: 'Failed to fetch author' });
  }
});

// ─── External link (Audible) ────────────────────────────────────
// POST   /api/audiobooks/authors/:id/external-id  { url }
// DELETE /api/audiobooks/authors/:id/external-id?source=Audible
router.post('/authors/:id/external-id', requireSession, refHttp.add('author'));
router.delete('/authors/:id/external-id', requireSession, refHttp.remove('author'));

// ─── DELETE /api/audiobooks/authors/:id ────────────────────────
// Deletes author: NAS folder + files first, then DB records
// (series → books → files → progress cascade via FK).
router.delete('/authors/:id', requireSession, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    // Kill any active streams on this author's book files before deleting
    const fileIds = await pool.query(
      `SELECT bf.id FROM book_files bf
       JOIN books b ON b.id = bf.book_id
       WHERE b.author_id = $1`,
      [id]
    );
    if (destroyStreams(fileIds.rows.map(f => 'book:' + f.id)) > 0) {
      await new Promise(r => setTimeout(r, 1200)); // let CIFS handles close
    }

    const authorRow = await pool.query('SELECT name FROM authors WHERE id = $1', [id]);
    if (authorRow.rows.length > 0) {
      const authorDir = path.join(await getAudiobookRoot(), authorRow.rows[0].name);
      try { fs.rmSync(authorDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }

    await pool.query('DELETE FROM authors WHERE id = $1', [id]);

    if (authorRow.rows.length > 0) {
      require('../library/activityLogger').logActivity(
        req.session.user_id, 'delete_author', 'author', id,
        { name: authorRow.rows[0].name }
      );
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Audiobooks] Delete author error:', error);
    res.status(500).json({ error: 'Failed to delete author' });
  }
});

// ─── GET /api/audiobooks/books/:id ─────────────────────────────
// Single book with its files (ordered by chapter) and the
// requesting user's saved progress.
router.get('/books/:id', requireSession, async (req, res) => {
  try {
    const { id } = req.params;
    const bookResult = await pool.query(
      `SELECT b.id, b.title, b.author_id, b.series_id, b.series_position, b.year, b.description,
              b.has_cover_art, b.cover_art_path, b.relative_path,
              a.name AS author_name,
              a.has_cover_art AS author_has_cover_art,
              s.title AS series_title,
              COALESCE(s.has_cover_art, FALSE) AS series_has_cover_art
       FROM books b
       JOIN authors a ON a.id = b.author_id
       LEFT JOIN book_series s ON s.id = b.series_id
       WHERE b.id = $1`,
      [id]
    );
    if (bookResult.rows.length === 0) {
      return res.status(404).json({ error: 'Book not found' });
    }
    const book = bookResult.rows[0];

    const filesResult = await pool.query(
      `SELECT id, title, chapter_number, file_name, relative_path, file_format, duration_seconds, file_size,
              relative_path IS NOT NULL AS has_file
       FROM book_files
       WHERE book_id = $1
       ORDER BY chapter_number ASC NULLS LAST, file_name ASC`,
      [id]
    );

    const totalResult = await pool.query(
      'SELECT COALESCE(SUM(duration_seconds), 0)::int AS total FROM book_files WHERE book_id = $1',
      [id]
    );

    const progressResult = await pool.query(
      `SELECT book_file_id, position_seconds, total_position_seconds, duration_seconds, updated_at
       FROM book_playback_progress
       WHERE user_id = $1 AND book_id = $2`,
      [req.session.user_id, id]
    );

    const linkResult = await pool.query(
      'SELECT source, external_id, url FROM book_external_ids WHERE book_id = $1 ORDER BY source',
      [id]
    );

    res.json({
      book: {
        id: book.id,
        title: book.title,
        author_id: book.author_id,
        author_name: book.author_name,
        series_id: book.series_id,
        series_title: book.series_title,
        series_position: book.series_position,
        year: book.year,
        description: book.description,
        has_cover_art: book.has_cover_art,
        cover_art_path: book.cover_art_path,
        author_has_cover_art: book.author_has_cover_art,
        series_has_cover_art: book.series_has_cover_art,
        relative_path: book.relative_path,
        total_duration_seconds: parseInt(totalResult.rows[0].total, 10),
        file_count: filesResult.rows.length,
        external_links: linkResult.rows,
      },
      files: filesResult.rows.map(f => ({
        id: f.id,
        title: f.title,
        chapter_number: f.chapter_number,
        file_name: f.file_name,
        file_format: f.file_format,
        duration_seconds: f.duration_seconds,
        file_size: f.file_size,
        has_file: !!f.has_file,
        stream_url: `/api/stream/book/${f.id}`,
        progress_url: `/api/audiobooks/files/${f.id}/progress`,
      })),
      progress: progressResult.rows.length > 0 ? {
        book_file_id: progressResult.rows[0].book_file_id,
        position_seconds: progressResult.rows[0].position_seconds,
        total_position_seconds: progressResult.rows[0].total_position_seconds,
        duration_seconds: progressResult.rows[0].duration_seconds,
        updated_at: progressResult.rows[0].updated_at,
      } : null,
    });
  } catch (error) {
    console.error('[Audiobooks] Book detail error:', error);
    res.status(500).json({ error: 'Failed to fetch book' });
  }
});

// ─── DELETE /api/audiobooks/books/:bookId/files/:fileId ────────
// Deletes a single book file: audio file first, then the DB row.
// Progress row survives with book_file_id = NULL (SET NULL).
router.delete('/books/:bookId/files/:fileId', requireSession, requireAdmin, async (req, res) => {
  try {
    const { bookId, fileId } = req.params;
    const fileResult = await pool.query(
      'SELECT id, relative_path FROM book_files WHERE id = $1 AND book_id = $2',
      [fileId, bookId]
    );
    if (fileResult.rows.length === 0) {
      return res.status(404).json({ error: 'Book file not found' });
    }
    const { relative_path } = fileResult.rows[0];

    if (destroyStreams('book:' + fileId) > 0) {
      await new Promise(r => setTimeout(r, 1200)); // let CIFS handles close
    }

    if (relative_path) {
      const fullPath = path.join(await getAudiobookRoot(), relative_path);
      await deleteFileSafely('book:' + fileId, fullPath);
      sweepSambaTemps(path.dirname(fullPath));
    }

    await pool.query('DELETE FROM book_files WHERE id = $1', [fileId]);

    res.json({ success: true });
  } catch (error) {
    console.error('[Audiobooks] Delete book file error:', error);
    res.status(500).json({ error: 'Failed to delete book file' });
  }
});

// ─── DELETE /api/audiobooks/books/:id ──────────────────────────
// Deletes book: audio files + NAS folder first, then DB record
// (files/progress cascade via FK).
router.delete('/books/:id', requireSession, requireAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    const fileIds = await pool.query('SELECT id FROM book_files WHERE book_id = $1', [id]);
    if (destroyStreams(fileIds.rows.map(f => 'book:' + f.id)) > 0) {
      await new Promise(r => setTimeout(r, 1200));
    }

    const bookRow = await pool.query(
      `SELECT b.title, b.relative_path, a.name AS author_name FROM books b
       JOIN authors a ON a.id = b.author_id WHERE b.id = $1`,
      [id]
    );
    if (bookRow.rows.length > 0) {
      const files = await pool.query(
        'SELECT id, relative_path FROM book_files WHERE book_id = $1 AND relative_path IS NOT NULL',
        [id]
      );
      for (const f of files.rows) {
        await deleteFileSafely('book:' + f.id, path.join(await getAudiobookRoot(), f.relative_path));
      }
      const bookDir = path.join(await getAudiobookRoot(), bookRow.rows[0].relative_path);
      try { fs.rmSync(bookDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }

    await pool.query('DELETE FROM books WHERE id = $1', [id]);

    if (bookRow.rows.length > 0) {
      require('../library/activityLogger').logActivity(
        req.session.user_id, 'delete_book', 'book', id,
        { title: bookRow.rows[0].title, author: bookRow.rows[0].author_name }
      );
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Audiobooks] Delete book error:', error);
    res.status(500).json({ error: 'Failed to delete book' });
  }
});

// ─── External link (Audible) ────────────────────────────────────
// POST   /api/audiobooks/books/:id/external-id  { url }
// DELETE /api/audiobooks/books/:id/external-id?source=Audible
router.post('/books/:id/external-id', requireSession, refHttp.add('book'));
router.delete('/books/:id/external-id', requireSession, refHttp.remove('book'));

// ─── PUT /api/audiobooks/files/:fileId/progress ────────────────
// Upserts the requesting user's position for a book file. Computes
// total_position_seconds = Σ(durations of files before this one) +
// position_seconds, and duration_seconds = book total — the book-wide
// resume position. One row per (user, book).
router.put('/files/:fileId/progress', requireSession, async (req, res) => {
  try {
    const { fileId } = req.params;
    let position = parseInt(req.body?.position_seconds, 10);
    if (isNaN(position) || position < 0) position = 0;

    const fileResult = await pool.query(
      'SELECT book_id FROM book_files WHERE id = $1',
      [fileId]
    );
    if (fileResult.rows.length === 0) {
      return res.status(404).json({ error: 'Book file not found' });
    }
    const bookId = fileResult.rows[0].book_id;

    const filesResult = await pool.query(
      `SELECT id, duration_seconds FROM book_files
       WHERE book_id = $1
       ORDER BY chapter_number ASC NULLS LAST, file_name ASC`,
      [bookId]
    );

    const files = filesResult.rows;

    // total = position within current file + durations of ALL files before it
    let total = position;
    for (const f of files) {
      if (f.id === fileId) break;
      total += (f.duration_seconds || 0);
    }
    // book total = sum of ALL file durations (every file counts)
    const bookTotal = files.reduce((n, f) => n + (f.duration_seconds || 0), 0);

    await pool.query(
      `INSERT INTO book_playback_progress (user_id, book_id, book_file_id, position_seconds, total_position_seconds, duration_seconds, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT (user_id, book_id)
       DO UPDATE SET book_file_id = $3, position_seconds = $4, total_position_seconds = $5, duration_seconds = $6, updated_at = NOW()`,
      [req.session.user_id, bookId, fileId, position, total, bookTotal]
    );

    res.json({ success: true, total_position_seconds: total, duration_seconds: bookTotal });
  } catch (error) {
    console.error('[Audiobooks] Progress error:', error);
    res.status(500).json({ error: 'Failed to save progress' });
  }
});

module.exports = router;

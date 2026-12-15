// ─── Audiobook library scan ────────────────────────────────────
// Walks <audiobook root>/<Author>/<Book>/… and brings the database in line with
// what is on disk. The filesystem is the source of truth: directories are
// catalogued as authors → books → files; records with no backing files are
// removed. Nothing on disk is ever moved or deleted.
//
// External links (Audible) drive author photos and book covers/metadata.

const fs = require('fs');
const path = require('path');
const pool = require('../../../db/pool');
const { getAudiobookRoot } = require('../../settings/service');
const shared = require('./shared');
const ref = require('../referenceLinks');
const lookup = require('../externalLookup');
const { writeTagsBatch } = require('../fileTags');

const SOURCE = ref.SOURCE_AUDIBLE;

async function authorHasLink(folder, source) {
  const r = await pool.query(
    `SELECT 1 FROM author_external_ids e JOIN authors a ON a.id = e.author_id
      WHERE a.relative_path = $1 AND e.source = $2 LIMIT 1`,
    [folder, source]
  );
  return r.rows.length > 0;
}

async function bookHasLink(relPath, source) {
  const r = await pool.query(
    `SELECT 1 FROM book_external_ids e JOIN books b ON b.id = e.book_id
      WHERE b.relative_path = $1 AND e.source = $2 LIMIT 1`,
    [relPath, source]
  );
  return r.rows.length > 0;
}

/**
 * True when an entity's metadata is already loaded and its cover is still on
 * disk, so the scan can skip it without any network call. A cover that has
 * vanished drops the entity back to needing a full pass.
 */
function isMetadataSettled(row, dirAbs, overrideCovers = false) {
  // With cover overriding on nothing is settled: the point of that toggle is to
  // replace art that is already there with what the source has now, and that
  // cannot happen to an entity the scan skips.
  if (overrideCovers) return false;
  if (!row.metadata_loaded || !row.has_cover_art) return false;
  return fs.existsSync(path.join(dirAbs, shared.COVER_NAME));
}

async function run(job, settings) {
  const root = await getAudiobookRoot();
  if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Audiobooks folder not found: ${root}`);
  }

  // ── collecting ──────────────────────────────────────────────
  job.phase = 'collecting';
  job.step = 'Collecting files';
  job.total = 1;
  job.done = 0;
  const authors = [];
  for (const authorFolder of shared.listDirs(root)) {
    if (authorFolder === 'Unsorted') continue;
    const authorDirAbs = path.join(root, authorFolder);
    const books = [];
    for (const bookFolder of shared.listDirs(authorDirAbs)) {
      const bookDirAbs = path.join(authorDirAbs, bookFolder);
      const files = shared.walkAudioFiles(bookDirAbs);
      if (files.length === 0) continue;
      books.push({ folder: bookFolder, dirAbs: bookDirAbs, files });
    }
    if (books.length === 0) continue;
    authors.push({ folder: authorFolder, dirAbs: authorDirAbs, books });
  }
  const fileCount = authors.reduce((n, a) => n + a.books.reduce((m, b) => m + b.files.length, 0), 0);
  const bookCount = authors.reduce((n, a) => n + a.books.length, 0);
  job.done = 1; // collecting complete

  // ── link_lookup (toggle-gated) ──────────────────────────────
  const authorLink = new Map();
  const bookLink = new Map();
  if (settings.audiobooks_auto_lookup_links) {
    job.phase = 'link_lookup';
    job.total = authors.length + bookCount; // one unit per entity examined
    job.done = 0;
    for (const a of authors) {
      if (job.cancel_requested) return;
      job.step = `Looking up ${a.folder}`;
      if (await authorHasLink(a.folder, SOURCE)) { job.done += 1; continue; }
      const found = await lookup.audibleSearchAuthor(a.folder);
      if (found) { authorLink.set(a.folder, found); job.summary.links_found += 1; }
      await shared.throttle();
      job.done += 1;
    }
    for (const a of authors) {
      for (const b of a.books) {
        if (job.cancel_requested) return;
        job.step = `Looking up ${b.folder}`;
        const relPath = `${a.folder}/${b.folder}`;
        if (await bookHasLink(relPath, SOURCE)) { job.done += 1; continue; }
        const found = await lookup.audibleSearchTitle(b.folder);
        if (found) { bookLink.set(relPath, found); job.summary.links_found += 1; }
        await shared.throttle();
        job.done += 1;
      }
    }
  }

  // ── scanning ────────────────────────────────────────────────
  job.phase = 'scanning';
  job.total = fileCount;
  job.done = 0;
  const mm = require('music-metadata');
  const authorRows = [];
  const scannedBooks = [];

  for (const a of authors) {
    if (job.cancel_requested) return;
    job.current_path = a.folder;
    job.step = `Scanning ${a.folder}`;
    const authorRow = await shared.findOrCreateAuthor(a.folder);
    if (authorRow.created) job.summary.added += 1;
    authorRows.push({ folder: a.folder, dirAbs: a.dirAbs, row: authorRow });
    const al = authorLink.get(a.folder);
    if (al) await ref.upsertLink('author', authorRow.id, al);

    for (const b of a.books) {
      if (job.cancel_requested) return;
      const relPath = `${a.folder}/${b.folder}`;
      const bookRow = await shared.findOrCreateBook(authorRow.id, b.folder, relPath);
      if (bookRow.created) job.summary.added += 1;
      const bl = bookLink.get(relPath);
      if (bl) await ref.upsertLink('book', bookRow.id, bl);

      const files = [];
      for (const abs of b.files) {
        if (job.cancel_requested) return;
        const meta = await shared.probeFile(abs, mm);
        const fileRel = shared.posixRel(root, abs);
        const ext = path.extname(abs).toLowerCase();
        const fileName = path.basename(abs);
        const title = meta.title || path.basename(abs, ext);
        let size = 0;
        try { size = fs.statSync(abs).size; } catch { /* ignore */ }

        await pool.query(
          `INSERT INTO book_files
             (book_id, title, chapter_number, file_name, relative_path, file_format, duration_seconds, file_size)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (book_id, relative_path) DO UPDATE SET
             title = EXCLUDED.title, chapter_number = EXCLUDED.chapter_number,
             file_name = EXCLUDED.file_name, file_format = EXCLUDED.file_format,
             duration_seconds = EXCLUDED.duration_seconds, file_size = EXCLUDED.file_size`,
          [bookRow.id, title, meta.trackNumber, fileName, fileRel, ext.slice(1), meta.duration, size]
        );
        files.push({ abs, meta, title });
        job.done += 1;
      }
      scannedBooks.push({ authorFolder: a.folder, folder: b.folder, dirAbs: b.dirAbs, authorRow, bookRow, files });
    }
  }

  // ── metadata: covers, DB fill, optional file override ───────
  // As in the music scan: "override metadata" is also the cover-override
  // switch, so art in the folder is used unless it is explicitly overridden.
  const overrideMeta = !!settings.audiobooks_override_metadata;
  job.phase = 'metadata';
  job.current_path = null;
  job.total = authorRows.length + scannedBooks.length; // one unit per entity examined
  job.done = 0;

  for (const ar of authorRows) {
    if (job.cancel_requested) return;
    job.done += 1;

    // Metadata already loaded and the cover is still on disk — nothing to do.
    if (isMetadataSettled(ar.row, ar.dirAbs, overrideMeta)) continue;

    // The folder's own cover first, before anything external is considered: a
    // library curated by hand shows its own art with no network call and no
    // write, and a read-only one can show art at all. Asked only when the
    // database holds no cover yet: re-adopting one already recorded would cost a
    // stat and an UPDATE on every scan, forever.
    if (!ar.row.has_cover_art && await shared.adoptExistingCover({ dirAbs: ar.dirAbs, relDir: ar.folder, table: 'authors', id: ar.row.id }) === 'adopted') {
      job.summary.covers_adopted += 1;
    }

    const link = await ref.getLink('author', ar.row.id, SOURCE);
    if (!link) { await shared.setMetadataLoaded('authors', ar.row.id, false); continue; }
    job.step = `Metadata ${ar.row.name}`;
    const meta = await lookup.audibleAuthorMeta(link.external_id);
    if (!meta) {
      await shared.setMetadataLoaded('authors', ar.row.id, false);
      await shared.throttle();
      continue;
    }

    if (settings.audiobooks_override_metadata && meta.name && meta.name !== ar.row.name) {
      await pool.query('UPDATE authors SET name = $2 WHERE id = $1', [ar.row.id, meta.name]);
    }
    const res = await shared.ensureCover({
      dirAbs: ar.dirAbs, relDir: ar.folder, table: 'authors', id: ar.row.id,
      fetchCoverUrl: async () => meta.coverUrl,
      overwrite: overrideMeta,
    });
    if (res === 'written') job.summary.covers += 1;

    // Loaded once the cover is in place — downloaded or the folder's own.
    const coverOk = shared.coverInPlace(res);
    await shared.setMetadataLoaded('authors', ar.row.id, coverOk);
    await shared.throttle();
  }

  for (const b of scannedBooks) {
    if (job.cancel_requested) return;
    job.done += 1;

    // Metadata already loaded and the cover is still on disk — nothing to do.
    if (isMetadataSettled(b.bookRow, b.dirAbs, overrideMeta)) continue;

    // The folder's own cover first, before anything external is considered: a
    // library curated by hand shows its own art with no network call and no
    // write, and a read-only one can show art at all. Asked only when the
    // database holds no cover yet: re-adopting one already recorded would cost a
    // stat and an UPDATE on every scan, forever.
    if (!b.bookRow.has_cover_art && await shared.adoptExistingCover({ dirAbs: b.dirAbs, relDir: `${b.authorFolder}/${b.folder}`, table: 'books', id: b.bookRow.id }) === 'adopted') {
      job.summary.covers_adopted += 1;
    }

    const link = await ref.getLink('book', b.bookRow.id, SOURCE);
    if (!link) { await shared.setMetadataLoaded('books', b.bookRow.id, false); continue; }
    job.step = `Metadata ${b.bookRow.title}`;
    const meta = await lookup.audibleProductMeta(link.external_id);
    if (!meta) {
      await shared.setMetadataLoaded('books', b.bookRow.id, false);
      await shared.throttle();
      continue;
    }

    const sets = [];
    const vals = [];
    if (settings.audiobooks_override_metadata && meta.title && meta.title !== b.bookRow.title) {
      sets.push(`title = $${sets.length + 2}`); vals.push(meta.title);
    }
    if (meta.description) { sets.push(`description = $${sets.length + 2}`); vals.push(meta.description); }
    if (sets.length) {
      await pool.query(`UPDATE books SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $1`, [b.bookRow.id, ...vals]);
    }

    const res = await shared.ensureCover({
      dirAbs: b.dirAbs, relDir: `${b.authorFolder}/${b.folder}`, table: 'books', id: b.bookRow.id,
      fetchCoverUrl: async () => meta.coverUrl,
      overwrite: overrideMeta,
    });
    if (res === 'written') job.summary.covers += 1;

    let tagErrors = 0;
    if (settings.audiobooks_override_metadata) {
      const ops = b.files.map((f) => ({
        path: f.abs,
        fields: {
          artist: b.authorRow.name,
          album: meta.title || b.bookRow.title,
          title: f.title,
          track: f.meta.trackNumber || null,
        },
      }));
      const r = await writeTagsBatch(ops, { overwrite: true });
      job.summary.tags_written += r.ok;
      job.summary.errors += r.errors;
      tagErrors = r.errors;
    }

    // Loaded once the cover is in place — downloaded or the folder's own — and
    // every tag wrote cleanly.
    const coverOk = shared.coverInPlace(res);
    await shared.setMetadataLoaded('books', b.bookRow.id, coverOk && tagErrors === 0);
    await shared.throttle();
  }

  // ── pruning ─────────────────────────────────────────────────
  job.phase = 'pruning';
  job.step = 'Removing records with no files';
  job.total = 1;
  job.done = 0;

  const fileRows = await pool.query('SELECT id, relative_path FROM book_files');
  for (const f of fileRows.rows) {
    if (job.cancel_requested) return;
    if (!f.relative_path || !fs.existsSync(path.join(root, f.relative_path))) {
      await pool.query('DELETE FROM book_files WHERE id = $1', [f.id]);
      job.summary.removed += 1;
    }
  }

  const emptyBooks = await pool.query(
    'SELECT b.id FROM books b WHERE NOT EXISTS (SELECT 1 FROM book_files f WHERE f.book_id = b.id)'
  );
  for (const b of emptyBooks.rows) {
    if (job.cancel_requested) return;
    await pool.query('DELETE FROM books WHERE id = $1', [b.id]);
    job.summary.removed += 1;
  }

  const emptyAuthors = await pool.query(
    'SELECT a.id FROM authors a WHERE NOT EXISTS (SELECT 1 FROM books b WHERE b.author_id = a.id)'
  );
  for (const a of emptyAuthors.rows) {
    if (job.cancel_requested) return;
    await pool.query('DELETE FROM authors WHERE id = $1', [a.id]);
    job.summary.removed += 1;
  }

  job.done = 1;
  job.step = 'Complete';
}

module.exports = { run };
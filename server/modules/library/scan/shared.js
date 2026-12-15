// ─── Library scan: shared helpers ──────────────────────────────
// Filesystem walking, media probing, cover handling and DB helpers used by the
// music / audiobooks / podcasts scans.

const fs = require('fs');
const path = require('path');
const pool = require('../../../db/pool');

const AUDIO_EXTS = new Set([
  '.flac', '.mp3', '.m4a', '.m4b', '.aac', '.ogg', '.oga', '.opus', '.wav',
]);

/** Immediate subdirectories of a directory (skips dot-entries), sorted. */
function listDirs(dirAbs) {
  try {
    return fs.readdirSync(dirAbs, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** Every audio file at any depth under a directory, sorted, root-relative paths. */
function walkAudioFiles(dirAbs) {
  const out = [];
  const walk = (d) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(d, e.name);
      if (e.isDirectory()) walk(abs);
      else if (e.isFile() && AUDIO_EXTS.has(path.extname(e.name).toLowerCase())) out.push(abs);
    }
  };
  walk(dirAbs);
  return out.sort();
}

/** Audio files directly inside a directory (not recursive), sorted. */
function listAudioFiles(dirAbs) {
  try {
    return fs.readdirSync(dirAbs, { withFileTypes: true })
      .filter((e) => e.isFile() && !e.name.startsWith('.') && AUDIO_EXTS.has(path.extname(e.name).toLowerCase()))
      .map((e) => path.join(dirAbs, e.name))
      .sort();
  } catch {
    return [];
  }
}

const posixRel = (root, abs) => path.relative(root, abs).split(path.sep).join('/');

/**
 * Read a media file's own embedded metadata, read-only. Never writes.
 * Returns { title, trackNumber, discNumber, year, duration }.
 * Every field is null when the file does not carry it.
 */
async function probeFile(absPath, musicMetadata) {
  const empty = { title: null, trackNumber: null, discNumber: null, year: null, duration: null };
  try {
    const meta = await musicMetadata.parseFile(absPath, { duration: true });
    const c = meta.common || {};
    const year = c.year
      ? parseInt(String(c.year).slice(0, 4), 10)
      : (c.date ? parseInt(String(c.date).slice(0, 4), 10) : null);
    return {
      title: c.title || null,
      trackNumber: (c.track && c.track.no) || null,
      discNumber: (c.disk && c.disk.no) || null,
      year: Number.isFinite(year) ? year : null,
      duration: meta.format && meta.format.duration ? Math.round(meta.format.duration) : null,
    };
  } catch {
    return empty;
  }
}

/** Download a URL to a local path. Returns true on success. */
async function downloadImage(url, destAbs) {
  if (!url) return false;
  try {
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    const r = await fetch(url, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return false;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 1000) return false;
    fs.writeFileSync(destAbs, buf);
    return true;
  } catch {
    return false;
  }
}

const COVER_NAME = 'cover.jpg';

// Cover target tables are a fixed allow-list (never interpolated from input).
const COVER_TABLES = new Set(['artists', 'albums', 'authors', 'books', 'podcasts']);

/**
 * Point an entity at a cover image its folder already holds.
 *
 * A library on disk is often curated by hand — cover.jpg next to the audio — and
 * that file is the folder's own art, so it is used as it is: no network call and
 * no write. This is the only path that can work on a read-only library, where a
 * downloaded cover could never be written at all, and it is what lets the
 * metadata pass settle instead of retrying the same entities forever.
 *
 * Returns 'adopted' when the file was there, 'absent' when it was not.
 */
async function adoptExistingCover({ dirAbs, relDir, table, id }) {
  if (!COVER_TABLES.has(table)) throw new Error(`Unknown cover table: ${table}`);
  if (!fs.existsSync(path.join(dirAbs, COVER_NAME))) return 'absent';

  await pool.query(
    `UPDATE ${table} SET has_cover_art = TRUE, cover_art_path = $2 WHERE id = $1`,
    [id, path.posix.join(relDir, COVER_NAME)]
  );
  return 'adopted';
}

/**
 * Get an entity's cover from the external source and write it.
 *
 * Called only from a metadata pass, and only for an entity the caller decided
 * needs one (see isMetadataSettled). A cover the folder already holds is kept
 * unless `overwrite` says otherwise: art somebody curated by hand is not thrown
 * away by a scan that was asked to fill gaps. With overwrite on — which is what
 * the library's "override metadata" toggle means — the external source wins
 * instead.
 *
 * A failed download leaves the current file untouched, since downloadImage only
 * writes on success. Returns 'written' | 'kept' | 'skipped'.
 */
async function ensureCover({ dirAbs, relDir, table, id, fetchCoverUrl, overwrite = false }) {
  if (!COVER_TABLES.has(table)) throw new Error(`Unknown cover table: ${table}`);

  if (!overwrite && await adoptExistingCover({ dirAbs, relDir, table, id }) === 'adopted') {
    return 'kept';
  }

  const destAbs = path.join(dirAbs, COVER_NAME);
  const relPath = path.posix.join(relDir, COVER_NAME);

  const url = await fetchCoverUrl();
  if (!url) return 'skipped';
  const ok = await downloadImage(url, destAbs);
  if (!ok) return 'skipped';

  await pool.query(
    `UPDATE ${table} SET has_cover_art = TRUE, cover_art_path = $2 WHERE id = $1`,
    [id, relPath]
  );
  return 'written';
}

/** Whether an ensureCover result leaves a usable cover in place. */
const coverInPlace = (res) => res === 'written' || res === 'kept';

// Entity tables that carry the metadata_loaded flag (fixed allow-list, never
// interpolated from input).
const METADATA_TABLES = new Set(['artists', 'albums', 'authors', 'books', 'podcasts']);

/**
 * Record whether an entity's metadata is fully loaded.
 *
 * true  = the external link resolved, the source returned metadata, the cover
 *         is on disk and any tag writing succeeded.
 * false = anything short of that, so the next scan retries it.
 */
async function setMetadataLoaded(table, id, loaded) {
  if (!METADATA_TABLES.has(table)) throw new Error(`Unknown metadata table: ${table}`);
  await pool.query(
    `UPDATE ${table} SET metadata_loaded = $2 WHERE id = $1`,
    [id, !!loaded]
  );
}

// ── Entity helpers (path-stable identity) ───────────────────────
// Entities are matched by the folder they live in, not just by display name —
// so a name taken from an external source never causes a duplicate on the next
// scan. Child rows carry the relative_path that identifies the folder.

async function findOrCreateArtist(folderName) {
  const found = await pool.query(
    'SELECT id, name, has_cover_art, cover_art_path, metadata_loaded FROM artists WHERE relative_path = $1',
    [folderName]
  );
  if (found.rows.length) return { ...found.rows[0], created: false };

  // Adopt a row created before folders were recorded (e.g. via Add Artist).
  const legacy = await pool.query(
    'SELECT id, name, has_cover_art, cover_art_path, metadata_loaded FROM artists WHERE name = $1 AND relative_path IS NULL LIMIT 1',
    [folderName]
  );
  if (legacy.rows.length) {
    await pool.query('UPDATE artists SET relative_path = $2 WHERE id = $1', [legacy.rows[0].id, folderName]);
    return { ...legacy.rows[0], created: false };
  }

  const ins = await pool.query(
    `INSERT INTO artists (name, relative_path) VALUES ($1, $2)
     ON CONFLICT (relative_path) WHERE relative_path IS NOT NULL DO NOTHING
     RETURNING id, name, has_cover_art, cover_art_path, metadata_loaded`,
    [folderName, folderName]
  );
  if (ins.rows.length) return { ...ins.rows[0], created: true };
  const again = await pool.query(
    'SELECT id, name, has_cover_art, cover_art_path, metadata_loaded FROM artists WHERE relative_path = $1',
    [folderName]
  );
  return { ...again.rows[0], created: false };
}

async function findOrCreateAlbum(artistId, artistFolder, albumFolder, albumTitle) {
  const relPath = `${artistFolder}/${albumFolder}`;

  const found = await pool.query(
    'SELECT id, title, year, has_cover_art, cover_art_path, metadata_loaded FROM albums WHERE artist_id = $1 AND relative_path = $2',
    [artistId, relPath]
  );
  if (found.rows.length) return { ...found.rows[0], created: false };

  // Adopt a row created before folders were recorded.
  const legacy = await pool.query(
    `SELECT a.id, a.title, a.year, a.has_cover_art, a.cover_art_path, a.metadata_loaded
       FROM albums a
      WHERE a.artist_id = $1 AND a.relative_path IS NULL
        AND (a.title = $2
             OR EXISTS (SELECT 1 FROM tracks t
                         WHERE t.album_id = a.id AND t.relative_path LIKE $3))
      LIMIT 1`,
    [artistId, albumTitle, `${relPath}/%`]
  );
  if (legacy.rows.length) {
    await pool.query('UPDATE albums SET relative_path = $2 WHERE id = $1', [legacy.rows[0].id, relPath]);
    return { ...legacy.rows[0], created: false };
  }

  const ins = await pool.query(
    `INSERT INTO albums (title, artist_id, relative_path) VALUES ($1, $2, $3)
     ON CONFLICT (artist_id, relative_path) WHERE relative_path IS NOT NULL DO NOTHING
     RETURNING id, title, year, has_cover_art, cover_art_path, metadata_loaded`,
    [albumTitle, artistId, relPath]
  );
  if (ins.rows.length) return { ...ins.rows[0], created: true };
  const again = await pool.query(
    'SELECT id, title, year, has_cover_art, cover_art_path, metadata_loaded FROM albums WHERE artist_id = $1 AND relative_path = $2',
    [artistId, relPath]
  );
  return { ...again.rows[0], created: false };
}

async function findOrCreateAuthor(folderName) {
  const found = await pool.query(
    'SELECT id, name, has_cover_art, cover_art_path, metadata_loaded FROM authors WHERE relative_path = $1',
    [folderName]
  );
  if (found.rows.length) return { ...found.rows[0], created: false };

  // Adopt a row created before folders were recorded (e.g. via Add Author).
  const legacy = await pool.query(
    'SELECT id, name, has_cover_art, cover_art_path, metadata_loaded FROM authors WHERE name = $1 AND relative_path IS NULL LIMIT 1',
    [folderName]
  );
  if (legacy.rows.length) {
    await pool.query('UPDATE authors SET relative_path = $2 WHERE id = $1', [legacy.rows[0].id, folderName]);
    return { ...legacy.rows[0], created: false };
  }

  const ins = await pool.query(
    `INSERT INTO authors (name, relative_path) VALUES ($1, $2)
     ON CONFLICT (relative_path) WHERE relative_path IS NOT NULL DO NOTHING
     RETURNING id, name, has_cover_art, cover_art_path, metadata_loaded`,
    [folderName, folderName]
  );
  if (ins.rows.length) return { ...ins.rows[0], created: true };
  const again = await pool.query(
    'SELECT id, name, has_cover_art, cover_art_path, metadata_loaded FROM authors WHERE relative_path = $1',
    [folderName]
  );
  return { ...again.rows[0], created: false };
}

async function findOrCreateBook(authorId, bookFolder, relPath) {
  const found = await pool.query(
    'SELECT id, title, has_cover_art, cover_art_path, metadata_loaded FROM books WHERE author_id = $1 AND relative_path = $2',
    [authorId, relPath]
  );
  if (found.rows.length) return { ...found.rows[0], created: false };

  const ins = await pool.query(
    `INSERT INTO books (author_id, title, relative_path) VALUES ($1, $2, $3)
     ON CONFLICT (author_id, relative_path) WHERE relative_path IS NOT NULL DO NOTHING
     RETURNING id, title, has_cover_art, cover_art_path, metadata_loaded`,
    [authorId, bookFolder, relPath]
  );
  if (ins.rows.length) return { ...ins.rows[0], created: true };
  const again = await pool.query(
    'SELECT id, title, has_cover_art, cover_art_path, metadata_loaded FROM books WHERE author_id = $1 AND relative_path = $2',
    [authorId, relPath]
  );
  return { ...again.rows[0], created: false };
}

async function findOrCreatePodcast(folderName) {
  const found = await pool.query(
    'SELECT id, name, has_cover_art, cover_art_path, metadata_loaded FROM podcasts WHERE relative_path = $1',
    [folderName]
  );
  if (found.rows.length) return { ...found.rows[0], created: false };

  // Adopt a row created before folders were recorded (e.g. via Add Podcast).
  const legacy = await pool.query(
    'SELECT id, name, has_cover_art, cover_art_path, metadata_loaded FROM podcasts WHERE name = $1 AND relative_path IS NULL LIMIT 1',
    [folderName]
  );
  if (legacy.rows.length) {
    await pool.query('UPDATE podcasts SET relative_path = $2 WHERE id = $1', [legacy.rows[0].id, folderName]);
    return { ...legacy.rows[0], created: false };
  }

  const ins = await pool.query(
    `INSERT INTO podcasts (name, relative_path) VALUES ($1, $2)
     ON CONFLICT (relative_path) WHERE relative_path IS NOT NULL DO NOTHING
     RETURNING id, name, has_cover_art, cover_art_path, metadata_loaded`,
    [folderName, folderName]
  );
  if (ins.rows.length) return { ...ins.rows[0], created: true };
  const again = await pool.query(
    'SELECT id, name, has_cover_art, cover_art_path, metadata_loaded FROM podcasts WHERE relative_path = $1',
    [folderName]
  );
  return { ...again.rows[0], created: false };
}

/** Resolve the library-owning user (the admin account; no hardcoded id). */
let libraryUserIdCache = null;
async function getLibraryUserId() {
  if (libraryUserIdCache) return libraryUserIdCache;
  const admin = await pool.query(
    "SELECT id FROM users WHERE role = 'admin' OR username = 'admin' ORDER BY created_at LIMIT 1"
  );
  if (admin.rows.length) { libraryUserIdCache = admin.rows[0].id; return libraryUserIdCache; }
  const first = await pool.query('SELECT id FROM users ORDER BY created_at LIMIT 1');
  libraryUserIdCache = first.rows.length ? first.rows[0].id : null;
  return libraryUserIdCache;
}

/** Sleep to throttle a burst of external requests. */
const throttle = () => new Promise((r) => setTimeout(r, 250));

module.exports = {
  AUDIO_EXTS,
  COVER_NAME,
  listDirs,
  listAudioFiles,
  walkAudioFiles,
  posixRel,
  probeFile,
  downloadImage,
  ensureCover,
  adoptExistingCover,
  coverInPlace,
  setMetadataLoaded,
  findOrCreateArtist,
  findOrCreateAlbum,
  findOrCreateAuthor,
  findOrCreateBook,
  findOrCreatePodcast,
  getLibraryUserId,
  throttle,
};
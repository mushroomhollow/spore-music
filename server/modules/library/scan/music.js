// ─── Music library scan ────────────────────────────────────────
// Walks <music root>/<Artist>/<Album>/… and brings the database in line with
// what is on disk. The filesystem is the source of truth:
//   - directories are catalogued as artists → albums → tracks;
//   - record field values come from each file's own embedded metadata;
//   - records with no backing files are removed.
//
// The scan never moves, renames or deletes anything on disk.
//
// External links (Deezer) drive cover images and metadata; the two library
// toggles decide whether the scan may search for missing links and whether it
// may write metadata back into the audio files.

const fs = require('fs');
const path = require('path');
const pool = require('../../../db/pool');
const { getMusicRoot } = require('../../settings/service');
const shared = require('./shared');
const ref = require('../referenceLinks');
const lookup = require('../externalLookup');
const { writeTagsBatch } = require('../fileTags');

const SOURCE = ref.SOURCE_DEEZER;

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
  const root = await getMusicRoot();
  if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Music folder not found: ${root}`);
  }
  const userId = await shared.getLibraryUserId();
  if (!userId) throw new Error('No user account available to own track records');

  // ── collecting ──────────────────────────────────────────────
  job.phase = 'collecting';
  job.step = 'Collecting files';
  job.total = 1;
  job.done = 0;
  const artists = [];
  const onDisk = new Set(); // every audio file found on disk, root-relative posix
  for (const artistFolder of shared.listDirs(root)) {
    const artistDirAbs = path.join(root, artistFolder);
    const albums = [];
    for (const albumFolder of shared.listDirs(artistDirAbs)) {
      const albumDirAbs = path.join(artistDirAbs, albumFolder);
      const files = shared.walkAudioFiles(albumDirAbs);
      if (files.length === 0) continue;
      for (const abs of files) onDisk.add(shared.posixRel(root, abs));
      albums.push({ folder: albumFolder, dirAbs: albumDirAbs, files });
    }
    if (albums.length === 0) continue;
    artists.push({ folder: artistFolder, dirAbs: artistDirAbs, albums });
  }
  const fileCount = artists.reduce((n, a) => n + a.albums.reduce((m, al) => m + al.files.length, 0), 0);
  const albumCount = artists.reduce((n, a) => n + a.albums.length, 0);
  job.done = 1; // collecting complete

  // ── link_lookup (toggle-gated) ──────────────────────────────
  // In "new files only" mode the scan is an import: entities that already
  // exist are left exactly as they are (no lookup, no metadata refresh, no
  // removals). Full mode reconciles everything.
  const newFilesOnly = !!settings.music_scan_new_files_only;
  const artistLink = new Map(); // artistFolder -> link
  const albumLink = new Map();  // `${artistFolder}|${albumFolder}` -> link
  if (settings.music_auto_lookup_links) {
    job.phase = 'link_lookup';
    job.total = artists.length + albumCount; // one unit per entity examined
    job.done = 0;

    // Existing links in one query per link table, instead of one query per
    // entity (an unlinked library used to cost ~1 query per artist and album).
    const linkedArtists = new Set((await pool.query(
      `SELECT a.relative_path FROM artist_external_ids e
         JOIN artists a ON a.id = e.artist_id
        WHERE e.source = $1 AND a.relative_path IS NOT NULL`,
      [SOURCE]
    )).rows.map((r) => r.relative_path));
    const linkedAlbums = new Set((await pool.query(
      `SELECT al.relative_path FROM album_external_ids e
         JOIN albums al ON al.id = e.album_id
        WHERE e.source = $1 AND al.relative_path IS NOT NULL`,
      [SOURCE]
    )).rows.map((r) => r.relative_path));

    // New-files-only: entities already in the database are skipped outright.
    const knownArtists = newFilesOnly
      ? new Set((await pool.query('SELECT relative_path FROM artists WHERE relative_path IS NOT NULL')).rows.map((r) => r.relative_path))
      : null;
    const knownAlbums = newFilesOnly
      ? new Set((await pool.query('SELECT relative_path FROM albums WHERE relative_path IS NOT NULL')).rows.map((r) => r.relative_path))
      : null;

    for (const a of artists) {
      if (job.cancel_requested) return;
      job.step = `Looking up ${a.folder}`;
      if (linkedArtists.has(a.folder) || (knownArtists && knownArtists.has(a.folder))) { job.done += 1; continue; }
      const found = await lookup.deezerSearchArtist(a.folder);
      if (found) { artistLink.set(a.folder, found); job.summary.links_found += 1; }
      await shared.throttle();
      job.done += 1;
    }
    for (const a of artists) {
      for (const al of a.albums) {
        if (job.cancel_requested) return;
        job.step = `Looking up ${a.folder} — ${al.folder}`;
        const albumPath = `${a.folder}/${al.folder}`;
        if (linkedAlbums.has(albumPath) || (knownAlbums && knownAlbums.has(albumPath))) { job.done += 1; continue; }
        const found = await lookup.deezerSearchAlbum(a.folder, al.folder);
        if (found) { albumLink.set(`${a.folder}|${al.folder}`, found); job.summary.links_found += 1; }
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
  const artistRows = [];
  const scannedAlbums = [];

  // New-files-only: files already catalogued are skipped without being opened.
  let knownTracks = null;
  if (newFilesOnly) {
    const r = await pool.query('SELECT relative_path FROM tracks WHERE user_id = $1', [userId]);
    knownTracks = new Set(r.rows.map((x) => x.relative_path).filter(Boolean));
  }

  for (const a of artists) {
    if (job.cancel_requested) return;
    job.current_path = a.folder;
    job.step = `Scanning ${a.folder}`;
    const artistRow = await shared.findOrCreateArtist(a.folder);
    if (artistRow.created) job.summary.added += 1;
    artistRows.push({ folder: a.folder, dirAbs: a.dirAbs, row: artistRow });
    const al = artistLink.get(a.folder);
    if (al) await ref.upsertLink('artist', artistRow.id, al);

    for (const album of a.albums) {
      if (job.cancel_requested) return;
      const albumRow = await shared.findOrCreateAlbum(artistRow.id, a.folder, album.folder, album.folder);
      if (albumRow.created) job.summary.added += 1;
      const lk = albumLink.get(`${a.folder}|${album.folder}`);
      if (lk) await ref.upsertLink('album', albumRow.id, lk);

      let albumYear = albumRow.year;
      const files = [];
      for (const abs of album.files) {
        if (job.cancel_requested) return;
        const relPath = shared.posixRel(root, abs);
        if (knownTracks && knownTracks.has(relPath)) { job.done += 1; continue; }
        const meta = await shared.probeFile(abs, mm);
        const title = meta.title || path.basename(abs, path.extname(abs));
        const fmt = path.extname(abs).slice(1).toLowerCase();
        let size = 0;
        try { size = fs.statSync(abs).size; } catch { /* ignore */ }

        await pool.query(
          `INSERT INTO tracks
             (user_id, title, artist_id, album_id, duration_seconds, file_format,
              relative_path, file_size, disc_number, track_number)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (user_id, relative_path) DO UPDATE SET
             title = EXCLUDED.title, artist_id = EXCLUDED.artist_id,
             album_id = EXCLUDED.album_id, duration_seconds = EXCLUDED.duration_seconds,
             file_format = EXCLUDED.file_format, file_size = EXCLUDED.file_size,
             disc_number = EXCLUDED.disc_number, track_number = EXCLUDED.track_number,
             updated_at = NOW()`,
          [userId, title, artistRow.id, albumRow.id, meta.duration, fmt,
           relPath, size, meta.discNumber || 0, meta.trackNumber]
        );
        if (!albumYear && meta.year) albumYear = meta.year;
        files.push({ abs, meta, title });
        job.done += 1;
      }
      if (!albumRow.year && albumYear) {
        await pool.query('UPDATE albums SET year = $2 WHERE id = $1 AND year IS NULL', [albumRow.id, albumYear]);
        albumRow.year = albumYear;
      }
      scannedAlbums.push({ artistFolder: a.folder, albumFolder: album.folder, dirAbs: album.dirAbs, artistRow, albumRow, files });
    }
  }

  // ── metadata: covers, DB fill, optional file override ───────
  // The "override metadata" toggle is also the cover-override switch: with it
  // on, art found from the source replaces what the folder already has; with it
  // off, a cover already in the folder is used as it is.
  const overrideMeta = !!settings.music_override_metadata;
  job.phase = 'metadata';
  job.current_path = null;
  job.total = artistRows.length + scannedAlbums.length; // one unit per entity examined
  job.done = 0;

  for (const ar of artistRows) {
    if (job.cancel_requested) return;
    job.done += 1;

    // New-files-only: an artist that already existed is never refreshed.
    if (newFilesOnly && !ar.row.created) continue;

    // Metadata already loaded and the cover is still on disk — nothing to do.
    if (isMetadataSettled(ar.row, ar.dirAbs, overrideMeta)) continue;

    // The folder's own cover first, before anything external is considered: a
    // library curated by hand shows its own art with no network call and no
    // write, and a read-only one can show art at all. Asked only when the
    // database holds no cover yet: re-adopting one already recorded would cost a
    // stat and an UPDATE on every scan, forever.
    if (!ar.row.has_cover_art && await shared.adoptExistingCover({ dirAbs: ar.dirAbs, relDir: ar.folder, table: 'artists', id: ar.row.id }) === 'adopted') {
      job.summary.covers_adopted += 1;
    }

    const link = await ref.getLink('artist', ar.row.id, SOURCE);
    if (!link) { await shared.setMetadataLoaded('artists', ar.row.id, false); continue; }
    job.step = `Metadata ${ar.row.name}`;
    const meta = await lookup.deezerArtistMeta(link.external_id);
    if (!meta) {
      await shared.setMetadataLoaded('artists', ar.row.id, false);
      await shared.throttle();
      continue;
    }

    if (settings.music_override_metadata && meta.name && meta.name !== ar.row.name) {
      await pool.query('UPDATE artists SET name = $2 WHERE id = $1', [ar.row.id, meta.name]);
    }
    const res = await shared.ensureCover({
      dirAbs: ar.dirAbs, relDir: ar.folder, table: 'artists', id: ar.row.id,
      fetchCoverUrl: async () => meta.coverUrl,
      overwrite: overrideMeta,
    });
    if (res === 'written') job.summary.covers += 1;

    // Loaded once the cover is in place — downloaded or the folder's own.
    const coverOk = shared.coverInPlace(res);
    await shared.setMetadataLoaded('artists', ar.row.id, coverOk);
    await shared.throttle();
  }

  for (const al of scannedAlbums) {
    if (job.cancel_requested) return;
    job.done += 1;

    // New-files-only: an album that already existed is never refreshed.
    if (newFilesOnly && !al.albumRow.created) continue;

    // Metadata already loaded and the cover is still on disk — nothing to do.
    if (isMetadataSettled(al.albumRow, al.dirAbs, overrideMeta)) continue;

    // The folder's own cover first, before anything external is considered: a
    // library curated by hand shows its own art with no network call and no
    // write, and a read-only one can show art at all. Asked only when the
    // database holds no cover yet: re-adopting one already recorded would cost a
    // stat and an UPDATE on every scan, forever.
    if (!al.albumRow.has_cover_art && await shared.adoptExistingCover({ dirAbs: al.dirAbs, relDir: `${al.artistFolder}/${al.albumFolder}`, table: 'albums', id: al.albumRow.id }) === 'adopted') {
      job.summary.covers_adopted += 1;
    }

    const link = await ref.getLink('album', al.albumRow.id, SOURCE);
    if (!link) { await shared.setMetadataLoaded('albums', al.albumRow.id, false); continue; }
    job.step = `Metadata ${al.albumRow.title}`;
    const meta = await lookup.deezerAlbumMeta(link.external_id);
    if (!meta) {
      await shared.setMetadataLoaded('albums', al.albumRow.id, false);
      await shared.throttle();
      continue;
    }

    const sets = [];
    const vals = [];
    if (overrideMeta && meta.title) {
      sets.push(`title = $${sets.length + 2}`); vals.push(meta.title);
    }
    if (meta.year && !al.albumRow.year) {
      sets.push(`year = $${sets.length + 2}`); vals.push(meta.year);
    }
    if (sets.length) {
      await pool.query(`UPDATE albums SET ${sets.join(', ')} WHERE id = $1`, [al.albumRow.id, ...vals]);
    }

    const res = await shared.ensureCover({
      dirAbs: al.dirAbs, relDir: `${al.artistFolder}/${al.albumFolder}`, table: 'albums', id: al.albumRow.id,
      fetchCoverUrl: async () => meta.coverUrl,
      overwrite: overrideMeta,
    });
    if (res === 'written') job.summary.covers += 1;

    let tagErrors = 0;
    if (overrideMeta) {
      // Match a file to its Deezer track listing. A plain position map is
      // wrong for multi-disc albums — disc 1 and disc 2 both have a track 1 —
      // so match on normalised title within the file's disc first, then on a
      // unique global title, and only then fall back to the file's own track
      // number (again preferring a same-disc hit).
      const normT = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
      const tracks = meta.tracks || [];
      const matchTrack = (f) => {
        const wantTitle = normT(f.meta.title || f.title);
        const disc = f.meta.discNumber != null ? f.meta.discNumber : null;
        if (disc != null && wantTitle) {
          const c = tracks.filter((t) => t.disc === disc && normT(t.title) === wantTitle);
          if (c.length === 1) return c[0];
        }
        if (wantTitle) {
          const c = tracks.filter((t) => normT(t.title) === wantTitle);
          if (c.length === 1) return c[0];
        }
        if (f.meta.trackNumber != null) {
          const sameDisc = tracks.filter((t) => t.position === f.meta.trackNumber && (disc == null || t.disc === disc));
          if (sameDisc.length === 1) return sameDisc[0];
          const anyPos = tracks.filter((t) => t.position === f.meta.trackNumber);
          if (anyPos.length === 1) return anyPos[0];
        }
        return null;
      };
      const ops = al.files.map((f) => {
        const d = matchTrack(f);
        return {
          path: f.abs,
          fields: {
            artist: meta.artistName || al.artistFolder,
            album: meta.title || al.albumRow.title,
            title: (d && d.title) || f.title,
            track: (d && d.position) || f.meta.trackNumber || null,
            disc: (d && d.disc) || f.meta.discNumber || null,
            year: meta.year || f.meta.year || null,
          },
        };
      });
      const r = await writeTagsBatch(ops, { overwrite: true });
      job.summary.tags_written += r.ok;
      job.summary.errors += r.errors;
      tagErrors = r.errors;

      // The scanning phase read these files before their tags existed, so the
      // rows still hold the old (missing) numbers. Re-read what was just
      // written and sync the DB — this covers both newly created rows and
      // existing rows whose files gained track/disc tags.
      for (let i = 0; i < ops.length; i++) {
        const fields = ops[i].fields;
        if (fields.track == null && fields.disc == null) continue;
        const f = al.files[i];
        const fresh = await shared.probeFile(f.abs, mm);
        await pool.query(
          `UPDATE tracks SET disc_number = $2, track_number = $3, updated_at = NOW()
             WHERE user_id = $1 AND relative_path = $4`,
          [userId, fresh.discNumber || 0, fresh.trackNumber, shared.posixRel(root, f.abs)]
        );
      }
    }

    // Loaded once the cover is in place — downloaded or the folder's own — and
    // every tag wrote cleanly.
    const coverOk = shared.coverInPlace(res);
    await shared.setMetadataLoaded('albums', al.albumRow.id, coverOk && tagErrors === 0);
    await shared.throttle();
  }

  // ── pruning ─────────────────────────────────────────────────
  // New-files-only is an import: nothing is removed. A full scan diffs the
  // catalogue against the file set collected from disk, so it no longer costs
  // one existence check per track against the share.
  job.phase = 'pruning';
  job.total = 1;
  job.done = 0;

  if (newFilesOnly) {
    job.step = 'Skipped — no records removed in new-files-only mode';
    job.done = 1;
  } else {
    job.step = 'Removing records with no files';
    const trackRows = await pool.query('SELECT id, relative_path FROM tracks WHERE user_id = $1', [userId]);
    const gone = trackRows.rows.filter((t) => !t.relative_path || !onDisk.has(t.relative_path));
    for (let i = 0; i < gone.length; i += 500) {
      if (job.cancel_requested) return;
      const ids = gone.slice(i, i + 500).map((t) => t.id);
      await pool.query('DELETE FROM tracks WHERE id = ANY($1::uuid[])', [ids]);
    }
    job.summary.removed += gone.length;

    const emptyAlbums = await pool.query(
      'SELECT a.id FROM albums a WHERE NOT EXISTS (SELECT 1 FROM tracks t WHERE t.album_id = a.id)'
    );
    for (const a of emptyAlbums.rows) {
      if (job.cancel_requested) return;
      await pool.query('DELETE FROM albums WHERE id = $1', [a.id]);
      job.summary.removed += 1;
    }

    const emptyArtists = await pool.query(
      'SELECT ar.id FROM artists ar WHERE NOT EXISTS (SELECT 1 FROM albums a WHERE a.artist_id = ar.id)'
    );
    for (const a of emptyArtists.rows) {
      if (job.cancel_requested) return;
      await pool.query('DELETE FROM artists WHERE id = $1', [a.id]);
      job.summary.removed += 1;
    }
    job.done = 1;
  }

  job.step = 'Complete';
}

module.exports = { run };
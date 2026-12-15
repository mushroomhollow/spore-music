// ─── Podcast library scan ──────────────────────────────────────
// Walks <podcast root>/<Podcast>/… and brings the database in line with what is
// on disk. The filesystem is the source of truth: directories are catalogued as
// podcasts → episodes; records with no backing files are removed. Nothing on
// disk is ever moved or deleted.
//
// External links (Audible) drive podcast covers.

const fs = require('fs');
const path = require('path');
const pool = require('../../../db/pool');
const { getPodcastRoot } = require('../../settings/service');
const shared = require('./shared');
const ref = require('../referenceLinks');
const lookup = require('../externalLookup');

const SOURCE = ref.SOURCE_AUDIBLE;

async function podcastHasLink(folder, source) {
  const r = await pool.query(
    `SELECT 1 FROM podcast_external_ids e JOIN podcasts p ON p.id = e.podcast_id
      WHERE p.relative_path = $1 AND e.source = $2 LIMIT 1`,
    [folder, source]
  );
  return r.rows.length > 0;
}

/**
 * True when a podcast's metadata is already loaded and its cover is still on
 * disk, so the scan can skip it without any network call. A cover that has
 * vanished drops it back to needing a full pass.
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
  const root = await getPodcastRoot();
  if (!root || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Podcasts folder not found: ${root}`);
  }

  // ── collecting ──────────────────────────────────────────────
  job.phase = 'collecting';
  job.step = 'Collecting files';
  job.total = 1;
  job.done = 0;
  const shows = [];
  for (const folder of shared.listDirs(root)) {
    if (folder === 'Unsorted') continue;
    const dirAbs = path.join(root, folder);
    const files = shared.listAudioFiles(dirAbs);
    if (files.length === 0) continue;
    shows.push({ folder, dirAbs, files });
  }
  const fileCount = shows.reduce((n, s) => n + s.files.length, 0);
  job.done = 1; // collecting complete

  // ── link_lookup (toggle-gated) ──────────────────────────────
  const showLink = new Map();
  if (settings.podcasts_auto_lookup_links) {
    job.phase = 'link_lookup';
    job.total = shows.length; // one unit per podcast examined
    job.done = 0;
    for (const s of shows) {
      if (job.cancel_requested) return;
      job.step = `Looking up ${s.folder}`;
      if (await podcastHasLink(s.folder, SOURCE)) { job.done += 1; continue; }
      const found = await lookup.audibleSearchPodcast(s.folder);
      if (found) { showLink.set(s.folder, found); job.summary.links_found += 1; }
      await shared.throttle();
      job.done += 1;
    }
  }

  // ── scanning ────────────────────────────────────────────────
  job.phase = 'scanning';
  job.total = fileCount;
  job.done = 0;
  const mm = require('music-metadata');
  const scannedShows = [];

  for (const s of shows) {
    if (job.cancel_requested) return;
    job.current_path = s.folder;
    job.step = `Scanning ${s.folder}`;
    const showRow = await shared.findOrCreatePodcast(s.folder);
    if (showRow.created) job.summary.added += 1;
    const sl = showLink.get(s.folder);
    if (sl) await ref.upsertLink('podcast', showRow.id, sl);

    const episodes = [];
    for (const abs of s.files) {
      if (job.cancel_requested) return;
      const meta = await shared.probeFile(abs, mm);
      const relPath = shared.posixRel(root, abs);
      const ext = path.extname(abs).toLowerCase();
      const fileName = path.basename(abs);
      const title = meta.title || path.basename(abs, ext);
      let size = 0;
      try { size = fs.statSync(abs).size; } catch { /* ignore */ }

      await pool.query(
        `INSERT INTO podcast_episodes
           (podcast_id, title, episode_number, duration_seconds, file_format, file_name, relative_path, file_size)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
         ON CONFLICT (podcast_id, relative_path) DO UPDATE SET
           title = EXCLUDED.title, episode_number = EXCLUDED.episode_number,
           duration_seconds = EXCLUDED.duration_seconds, file_format = EXCLUDED.file_format,
           file_name = EXCLUDED.file_name, file_size = EXCLUDED.file_size,
           updated_at = NOW()`,
        [showRow.id, title, meta.trackNumber, meta.duration, ext.slice(1), fileName, relPath, size]
      );
      episodes.push({ abs, meta, title });
      job.done += 1;
    }
    scannedShows.push({ folder: s.folder, dirAbs: s.dirAbs, row: showRow, episodes });
  }

  // ── metadata: covers ────────────────────────────────────────
  const overrideMeta = !!settings.podcasts_override_metadata;
  job.phase = 'metadata';
  job.current_path = null;
  job.total = scannedShows.length; // one unit per podcast examined
  job.done = 0;

  for (const s of scannedShows) {
    if (job.cancel_requested) return;
    job.done += 1;

    // Metadata already loaded and the cover is still on disk — nothing to do.
    if (isMetadataSettled(s.row, s.dirAbs, overrideMeta)) continue;

    // The folder's own cover first, before anything external is considered: a
    // library curated by hand shows its own art with no network call and no
    // write, and a read-only one can show art at all. Asked only when the
    // database holds no cover yet: re-adopting one already recorded would cost a
    // stat and an UPDATE on every scan, forever.
    if (!s.row.has_cover_art && await shared.adoptExistingCover({ dirAbs: s.dirAbs, relDir: s.folder, table: 'podcasts', id: s.row.id }) === 'adopted') {
      job.summary.covers_adopted += 1;
    }

    const link = await ref.getLink('podcast', s.row.id, SOURCE);
    if (!link) { await shared.setMetadataLoaded('podcasts', s.row.id, false); continue; }
    job.step = `Metadata ${s.row.name}`;
    const meta = await lookup.audibleProductMeta(link.external_id);
    if (!meta) {
      await shared.setMetadataLoaded('podcasts', s.row.id, false);
      await shared.throttle();
      continue;
    }

    const res = await shared.ensureCover({
      dirAbs: s.dirAbs, relDir: s.folder, table: 'podcasts', id: s.row.id,
      fetchCoverUrl: async () => meta.coverUrl,
      overwrite: overrideMeta,
    });
    if (res === 'written') job.summary.covers += 1;

    // Loaded once the cover is in place — downloaded or the folder's own.
    const coverOk = shared.coverInPlace(res);
    await shared.setMetadataLoaded('podcasts', s.row.id, coverOk);
    await shared.throttle();
  }

  // ── pruning ─────────────────────────────────────────────────
  job.phase = 'pruning';
  job.step = 'Removing records with no files';
  job.total = 1;
  job.done = 0;

  const episodeRows = await pool.query('SELECT id, relative_path FROM podcast_episodes');
  for (const e of episodeRows.rows) {
    if (job.cancel_requested) return;
    if (!e.relative_path || !fs.existsSync(path.join(root, e.relative_path))) {
      await pool.query('DELETE FROM podcast_episodes WHERE id = $1', [e.id]);
      job.summary.removed += 1;
    }
  }

  const emptyShows = await pool.query(
    'SELECT p.id FROM podcasts p WHERE NOT EXISTS (SELECT 1 FROM podcast_episodes e WHERE e.podcast_id = p.id)'
  );
  for (const p of emptyShows.rows) {
    if (job.cancel_requested) return;
    await pool.query('DELETE FROM podcasts WHERE id = $1', [p.id]);
    job.summary.removed += 1;
  }

  job.done = 1;
  job.step = 'Complete';
}

module.exports = { run };
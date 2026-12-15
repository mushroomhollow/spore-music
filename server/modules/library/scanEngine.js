// ─── Library scan engine ───────────────────────────────────────
// Registry for the three library-wide scan jobs (music, audiobooks, podcasts).
// Each job runs entirely server-side — the browser is only a viewer — and each
// has its own one-at-a-time guard. The three may run concurrently and do not
// interfere (separate roots, separate records).
//
// Job state is in memory: a server restart clears it.

const { getGlobalSettings } = require('../settings/service');
const music = require('./scan/music');
const audiobooks = require('./scan/audiobooks');
const podcasts = require('./scan/podcasts');

const LIBRARIES = ['music', 'audiobooks', 'podcasts'];
const RUNNERS = { music: music.run, audiobooks: audiobooks.run, podcasts: podcasts.run };

const jobs = new Map(); // library -> job

// Overall progress is a weighted blend of the phases, so the bar reflects the
// whole job rather than just the file-scanning stretch. The denominator is
// fixed when the job starts (link_lookup's weight is zeroed when that library's
// auto-lookup toggle is off), so the bar never reaches 100% early and never
// jumps backwards. Within a phase, done/total fill that phase's slice.
const PHASE_ORDER = ['collecting', 'link_lookup', 'scanning', 'metadata', 'pruning'];
const PHASE_WEIGHTS = {
  collecting: 5,
  link_lookup: 20,
  scanning: 45,
  metadata: 25,
  pruning: 5,
};

function phaseWeights(job) {
  const w = { ...PHASE_WEIGHTS };
  if (!job.link_lookup_enabled) w.link_lookup = 0;
  return w;
}

function phaseFraction(job) {
  // A phase with no measurable work counts as complete.
  if (!job.total || job.total <= 0) return 1;
  return Math.max(0, Math.min(1, job.done / job.total));
}

/** 0-100 across the whole job. */
function overallPercent(job) {
  if (job.status === 'done') return 100;
  const w = phaseWeights(job);
  const totalWeight = PHASE_ORDER.reduce((n, p) => n + w[p], 0) || 1;
  let acc = 0;
  for (const p of PHASE_ORDER) {
    if (p === job.phase) { acc += w[p] * phaseFraction(job); break; }
    acc += w[p];
  }
  return Math.max(0, Math.min(100, Math.round((acc / totalWeight) * 100)));
}

function blankSummary() {
  return { added: 0, removed: 0, covers: 0, covers_adopted: 0, links_found: 0, tags_written: 0, errors: 0 };
}

function publicJob(job) {
  return {
    status: job.status,
    phase: job.phase,
    step: job.step,
    done: job.done,
    total: job.total,
    percent: overallPercent(job),
    current_path: job.current_path,
    summary: job.summary,
    error: job.error,
    started_at: job.started_at,
    finished_at: job.finished_at,
  };
}

function finalize(job, status) {
  job.status = status;
  job.phase = 'done';
  job.current_path = null;
  job.finished_at = Date.now();
  job.step = status === 'done' ? 'Complete' : status === 'cancelled' ? 'Cancelled' : 'Failed';
}

/**
 * Start a library scan. Returns { already: true } when one is already running
 * for that library (the guard is not an error).
 */
function start(library) {
  if (!RUNNERS[library]) return { error: `Unknown library: ${library}` };

  const current = jobs.get(library);
  if (current && (current.status === 'queued' || current.status === 'running')) {
    return { already: true, job: publicJob(current) };
  }

  const job = {
    library,
    status: 'queued',
    phase: 'collecting',
    step: 'Starting',
    done: 0,
    total: 0,
    current_path: null,
    summary: blankSummary(),
    error: null,
    started_at: Date.now(),
    finished_at: null,
    cancel_requested: false,
    link_lookup_enabled: false,
  };
  jobs.set(library, job);

  (async () => {
    try {
      const settings = await getGlobalSettings();
      // Whether link_lookup runs is decided up front so the progress
      // denominator stays fixed for the whole job.
      job.link_lookup_enabled = !!settings[`${library}_auto_lookup_links`];
      job.status = 'running';
      await RUNNERS[library](job, settings);
      finalize(job, job.cancel_requested ? 'cancelled' : 'done');
      console.log(`[Scan] ${library} ${job.status}:`, JSON.stringify(job.summary));
    } catch (err) {
      job.error = err && err.message ? err.message : String(err);
      finalize(job, 'failed');
      console.error(`[Scan] ${library} scan failed:`, err && err.stack ? err.stack : err);
    }
  })();

  return { already: false, job: publicJob(job) };
}

/** Request cancellation; the scan stops at its next boundary. */
function cancel(library) {
  const job = jobs.get(library);
  if (!job || (job.status !== 'queued' && job.status !== 'running')) return false;
  job.cancel_requested = true;
  return true;
}

/** Status of all three libraries. */
function getStatus() {
  const out = {};
  for (const lib of LIBRARIES) {
    const job = jobs.get(lib);
    out[lib] = job ? publicJob(job) : { status: 'none' };
  }
  return out;
}

module.exports = { LIBRARIES, start, cancel, getStatus };
import { Play, X, Loader2 } from 'lucide-react';

const DONE_VISIBLE_MS = 120000;

function isRunning(job) {
  return job && (job.status === 'running' || job.status === 'queued');
}

function summaryLine(job) {
  const s = job.summary || {};
  const bits = [];
  if (s.added) bits.push(`${s.added} added`);
  if (s.removed) bits.push(`${s.removed} removed`);
  if (s.covers) bits.push(`${s.covers} covers fetched`);
  if (s.covers_adopted) bits.push(`${s.covers_adopted} covers from disk`);
  if (s.links_found) bits.push(`${s.links_found} links found`);
  if (s.tags_written) bits.push(`${s.tags_written} files tagged`);
  if (s.errors) bits.push(`${s.errors} errors`);
  return bits.length ? bits.join(' · ') : 'Nothing new to do.';
}

/**
 * Scan controls for ONE library: Start button, live progress and a Cancel while
 * it runs. Rendered inside that library's own settings box.
 *
 * @param {Object} props
 * @param {string} props.library - 'music' | 'audiobooks' | 'podcasts'
 * @param {Object} props.job - that library's job from useScanStatus()
 * @param {Function} props.onStart
 * @param {Function} props.onCancel
 * @param {string|null} props.starting - library id currently being started
 */
export default function ScanActivity({ library, job, onStart, onCancel, starting }) {
  const j = job || { status: 'none' };
  const running = isRunning(j);
  const done = j.done || 0;
  const total = j.total || 0;
  // Server-computed overall progress across every phase (link lookup, file
  // scanning, metadata, pruning) — not just this phase's counts.
  const pct = typeof j.percent === 'number' ? j.percent : 0;
  const recentDone = j.status === 'done' && j.finished_at
    && (Date.now() - j.finished_at) < DONE_VISIBLE_MS;
  const failed = j.status === 'failed';

  return (
    <div className="border-t-2 border-accent2/20 pt-3 mt-3">
      <div className="flex items-center gap-2">
        <button
          onClick={() => onStart(library)}
          disabled={running || starting === library}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent1/20 text-accent1 font-bold text-xs border border-accent1/30 hover:bg-accent1/30 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {running || starting === library
            ? <Loader2 size={13} className="animate-spin" />
            : <Play size={13} />}
          {running ? 'Scanning… *' : 'Scan *'}
        </button>

        {running && (
          <button
            onClick={() => onCancel(library)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-danger/20 text-danger font-bold text-xs border border-danger/30 hover:bg-danger/30 transition-colors"
          >
            <X size={13} /> Cancel *
          </button>
        )}

        {running && total > 0 && (
          <span className="ml-auto text-xs font-semibold text-dark tabular-nums">{done}/{total}</span>
        )}
      </div>

      {running && (
        <div className="mt-2">
          <div className="text-xs text-accent1 truncate mb-1">{j.step || j.phase}</div>
          <div className="h-1.5 w-full rounded-full bg-accent2/20 overflow-hidden">
            <div className="h-full bg-accent1 transition-all duration-500" style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {!running && recentDone && (
        <p className="text-xs text-accent1/80 mt-2">{summaryLine(j)}</p>
      )}
      {!running && failed && (
        <p className="text-xs text-danger mt-2">Scan failed: {j.error}</p>
      )}
    </div>
  );
}
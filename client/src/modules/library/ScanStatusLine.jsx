import { Loader2 } from 'lucide-react';

/**
 * Read-only scan status line for a detail page.
 *
 * Shows a live "Scanning…" line while the relevant library scan is working
 * inside this entity's directory. Renders nothing otherwise — it never starts
 * or controls anything.
 *
 * @param {Object} props
 * @param {string} props.library - 'music' | 'audiobooks' | 'podcasts'
 * @param {string} [props.dirPrefix] - the entity's folder path; when given, the
 *   line only shows if the running scan is inside it
 * @param {Object} props.statuses - from useScanStatus()
 */
export default function ScanStatusLine({ library, dirPrefix, statuses }) {
  const job = statuses && statuses[library];
  if (!job || (job.status !== 'running' && job.status !== 'queued')) return null;

  const current = job.current_path || '';
  if (dirPrefix && current && !current.startsWith(dirPrefix)) return null;

  return (
    <div className="flex items-center gap-2 text-xs text-accent1 mb-3">
      <Loader2 size={13} className="animate-spin shrink-0" />
      <span className="truncate">Scanning… {job.step || job.phase}</span>
      {job.total > 0 && (
        <span className="tabular-nums text-dark shrink-0">{job.done || 0}/{job.total}</span>
      )}
    </div>
  );
}
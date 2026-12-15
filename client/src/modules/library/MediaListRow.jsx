import React from 'react';

const TONES = {
  accent: 'text-accent1/60 hover:text-accent1 hover:bg-accent1/10',
  accent2: 'text-accent2 hover:text-accent1 hover:bg-accent1/10',
  warn: 'text-warn hover:text-warn hover:bg-warn/10',
  muted: 'text-accent2/60 hover:text-warn hover:bg-accent1/10',
  danger: 'text-danger/60 hover:text-danger hover:bg-danger/10',
};

/**
 * Shared media list row (album tracks, podcast episodes).
 * Index + title/meta + duration on the right, action buttons on the far right.
 *
 * @param {Object} props
 * @param {number} props.index - 1-based row number
 * @param {string} props.title
 * @param {ReactNode} [props.meta] - sub-line content (already colored/styled)
 * @param {string} [props.duration='--:--']
 * @param {boolean} [props.dimmed=false] - no file → faded row
 * @param {boolean} [props.disabled=false] - row click disabled (e.g. queue active)
 * @param {number|null} [props.progress=null] - 0-100 download progress bar
 * @param {number|null} [props.playbackProgress=null] - 0-100 listening progress bar
 * @param {Function} [props.onClick] - row click (play / navigate)
 * @param {Array} [props.actions] - [{ key, icon, title, onClick, hidden?, disabled?, tone? }]
 *        tone: 'accent' | 'accent2' | 'warn' | 'muted' | 'danger'
 */
export default function MediaListRow({
  index,
  title,
  meta,
  duration = '--:--',
  dimmed = false,
  disabled = false,
  progress = null,
  playbackProgress = null,
  onClick,
  actions = [],
}) {
  return (
    <div className={`flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-accent1/10 transition-colors group ${dimmed ? 'opacity-40' : ''}`}>
      <button
        onClick={onClick}
        disabled={disabled}
        className="flex items-center gap-3 flex-1 min-w-0 text-left disabled:cursor-not-allowed"
      >
        <span className="text-accent2 text-xs w-6 text-right shrink-0 font-mono">{index}</span>
        <div className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-dark truncate">{title}</span>
          {meta && <span className="block text-xs truncate">{meta}</span>}
          {playbackProgress != null && (
            <span className="block mt-1 h-1 rounded-full bg-accent1/15 overflow-hidden">
              <span className="block h-full bg-accent1/70 transition-all" style={{ width: `${playbackProgress}%` }} />
            </span>
          )}
          {progress != null && (
            <span className="block mt-1 h-1 rounded-full bg-accent2/20 overflow-hidden">
              <span className="block h-full bg-warn transition-all" style={{ width: `${progress}%` }} />
            </span>
          )}
        </div>
        <span className="sm-row-meta">{duration}</span>
      </button>
      {actions.filter(a => !a.hidden).map(a => (
        <button
          key={a.key}
          onClick={a.onClick}
          disabled={a.disabled}
          title={a.title}
          className={`p-1.5 rounded-lg transition-colors shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${TONES[a.tone] || TONES.accent}`}
        >
          {a.icon}
        </button>
      ))}
    </div>
  );
}

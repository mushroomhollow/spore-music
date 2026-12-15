// Shared duration formatter — the single source of truth for the client.
// h:mm:ss for hour-long media (podcasts, audiobooks), m:ss otherwise (music).
// Returns `fallback` (default '') when secs is falsy or NaN — callers pass
// '--:--' where an unknown duration should render as such.
export function formatDuration(secs, fallback = '') {
  if (!secs || isNaN(secs)) return fallback;
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  if (h > 0) return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

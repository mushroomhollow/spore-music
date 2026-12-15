// The view beacon.
//
// Spore-Music's UI is one document with no router: tabs and drill-downs are
// local state, so the address bar never changes and the server cannot tell which
// screen anyone opened. This is the only place that knows, so it says so — one
// short POST per screen change to /api/metrics/view, which the server counts into
// the same per-minute window it reports from.
//
// It is deliberately incapable of mattering: the request is fire-and-forget,
// failures are swallowed, a repeated view is not sent twice, and with reporting
// switched off the endpoint answers 204 and counts nothing. No user, session or
// library data is sent — the cookie identifies the session, and the body carries
// only a screen name and, when the browser offers one, the host the visit
// arrived from (never a URL, never a path).

const ENDPOINT = '/api/metrics/view';

// The server's own rule (`METRICS-API.md`: `^[a-z][a-z0-9-]{0,24}$`). Checked
// here too, so a typo in a screen id is a no-op rather than a rejected request.
const VIEW_RE = /^[a-z][a-z0-9-]{0,24}$/;

// The last screen reported by this tab, so re-renders and no-op navigations do
// not inflate the count.
let lastReported = null;

function arrivalHost() {
  try {
    if (!document.referrer) return '';
    const url = new URL(document.referrer);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    return url.hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Report the screen someone just opened. Never throws, never blocks. */
export function reportView(view) {
  if (typeof view !== 'string' || !VIEW_RE.test(view)) return;
  if (view === lastReported) return;
  lastReported = view;

  try {
    const body = JSON.stringify({ view, referrer: arrivalHost() });
    // sendBeacon survives a navigation — the common case is a screen change
    // immediately before the tab is backgrounded on mobile.
    if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
      const blob = new Blob([body], { type: 'application/json' });
      if (navigator.sendBeacon(ENDPOINT, blob)) return;
    }
    fetch(ENDPOINT, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* telemetry is never allowed to break a screen */
  }
}

// ─── Shared name sanitizer for audiobook folders ───────────────
// Extracted from routes.js so the refresh job and the CRUD routes
// sanitize identically (a book created by either path must produce
// the same folder name).

function sanitizeName(raw) {
  return raw.trim()
    .replace(/[\/\\:*?"<>|]/g, '')         // path-hostile characters
    .replace(/[\u0000-\u001f\u007f]/g, '') // control characters
    .replace(/\s+/g, ' ')                  // collapse internal whitespace
    .replace(/^\.+|\.+$/g, '')             // leading/trailing dots (hidden dirs)
    .trim();
}

/**
 * Strict series-position parser: accepts plain decimals ('1', '1.5') only.
 * '1-3' (omnibus), 'Book 1', '1/3' etc. → null. NOTE: parseFloat('1-3') is 1,
 * so a NaN check alone does NOT catch omnibus ranges — the regex must reject
 * anything with non-numeric characters.
 */
function parseSeriesPosition(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const s = String(raw).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}

module.exports = { sanitizeName, parseSeriesPosition };

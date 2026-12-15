// ─── External source lookups ───────────────────────────────────
// Fetches metadata and cover-image URLs from the two supported sources:
//   Deezer  — music (artist, album), via the public JSON API.
//   Audible — audiobooks (author, book) and podcasts, by reading the public
//             product/author pages (Audible has no public API).
//
// Every function is best-effort: on failure it resolves to null so a scan can
// skip an entity rather than abort.

const UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
  'Chrome/120.0.0.0 Safari/537.36';

const DEEZER_API = 'https://api.deezer.com';
const AUDIBLE = 'https://www.audible.com';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
}

async function getJson(url, { timeoutMs = 20000 } = {}) {
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  }
}

async function getText(url, { timeoutMs = 25000 } = {}) {
  try {
    const r = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': UA, Accept: 'text/html' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return null;
    return await r.text();
  } catch {
    return null;
  }
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&ndash;/g, '\u2013').replace(/&mdash;/g, '\u2014').replace(/&nbsp;/g, ' ');
}

function metaContent(html, prop) {
  const m = html.match(new RegExp(`<meta property="${prop}" content="([^"]*)"`, 'i'))
    || html.match(new RegExp(`<meta name="${prop}" content="([^"]*)"`, 'i'));
  return m ? decodeEntities(m[1]).trim() || null : null;
}

// ── Deezer ────────────────────────────────────────────────────────────────

/**
 * Search Deezer for an artist → { external_id, url } or null.
 *
 * Deezer carries several exact-name hits for the same artist (unused clones,
 * old duplicates, tribute pages) and the search is not popularity-ordered —
 * picking the first name match grabs a 31-fan clone over the 28k-fan real
 * artist. Rank exact-name matches by nb_fan and take the most popular; only
 * fall back to the non-exact list (also fan-ranked) when nothing matches.
 */
async function deezerSearchArtist(name) {
  const data = await getJson(`${DEEZER_API}/search/artist?q=${encodeURIComponent(name)}&limit=25`);
  const list = (data && data.data) || [];
  if (list.length === 0) return null;
  const byFans = (a, b) => (b.nb_fan || 0) - (a.nb_fan || 0);
  const exact = list.filter((a) => norm(a.name) === norm(name)).sort(byFans);
  const pick = exact.length ? exact[0] : list.slice().sort(byFans)[0];
  return { source: 'Deezer', kind: 'artist', external_id: String(pick.id), url: pick.link };
}

/**
 * Strip the decorations a folder name carries but the source does not:
 * a leading release year "(2001) " / "[2001] " and trailing edition
 * qualifiers "(Special Edition)".
 */
function stripAlbumDecoration(title) {
  return String(title || '')
    .replace(/^\s*[(\[]\s*\d{4}\s*[)\]]\s*/, '')
    .replace(/\s*[(\[]\s*(special|deluxe|remaster(ed)?|expanded|anniversary|edition)[^)\]]*[)\]]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Search Deezer for an album by artist + folder name.
 *
 * The folder name carries a "(YYYY) " prefix and often an edition qualifier;
 * both are stripped before searching and before comparing. Deezer's public
 * search takes plain text — the `artist:"x" album:"y"` syntax returns nothing.
 */
async function deezerSearchAlbum(artistName, albumFolderName) {
  const wantTitle = stripAlbumDecoration(albumFolderName);
  const q = `${String(artistName || '').trim()} ${wantTitle}`.trim();
  const data = await getJson(`${DEEZER_API}/search/album?q=${encodeURIComponent(q)}&limit=15`);
  const list = (data && data.data) || [];
  if (list.length === 0) return null;

  const sameArtist = (a) => norm(a && a.artist && a.artist.name) === norm(artistName);
  const exactTitle = (a) => norm(stripAlbumDecoration(a.title)) === norm(wantTitle);

  const pick =
    list.find((a) => exactTitle(a) && sameArtist(a)) ||
    list.find((a) => exactTitle(a)) ||
    null;
  if (!pick) return null;
  return { source: 'Deezer', kind: 'album', external_id: String(pick.id), url: pick.link };
}

/** Deezer artist → { name, coverUrl }. */
async function deezerArtistMeta(externalId) {
  const a = await getJson(`${DEEZER_API}/artist/${externalId}`);
  if (!a || !a.id) return null;
  return { name: a.name || null, coverUrl: a.picture_xl || a.picture_big || a.picture_medium || null };
}

/**
 * Deezer album → { title, year, coverUrl, tracks: [{ position, disc, title }] }.
 *
 * The track objects embedded in /album/<id> carry NO position or disc fields,
 * so they cannot drive per-file metadata. The dedicated /album/<id>/tracks
 * endpoint returns track_position and disk_number for every track — fetch it
 * there, paginated until the whole listing is in hand (albums above 500
 * tracks would otherwise lose their tail).
 */
async function deezerAlbumMeta(externalId) {
  const a = await getJson(`${DEEZER_API}/album/${externalId}`);
  if (!a || !a.id) return null;
  const date = a.original_release_date || a.release_date || '';
  const year = /^\d{4}/.test(String(date)) ? parseInt(String(date).slice(0, 4), 10) : null;

  const tracks = [];
  const PAGE = 500;
  let offset = 0;
  for (;;) {
    const page = await getJson(`${DEEZER_API}/album/${externalId}/tracks?limit=${PAGE}&offset=${offset}`);
    const rows = (page && page.data) || [];
    for (const t of rows) {
      tracks.push({
        id: t.id != null ? String(t.id) : null,
        position: t.track_position || null,
        disc: t.disk_number || null,
        title: t.title || null,
      });
    }
    offset += rows.length;
    // Stop on an empty page, a short page, or once 'total' is reached.
    if (rows.length === 0 || rows.length < PAGE) break;
    if (page.total != null && offset >= page.total) break;
  }

  return {
    title: a.title || null,
    year,
    artistName: (a.artist && a.artist.name) || null,
    coverUrl: a.cover_xl || a.cover_big || a.cover_medium || null,
    tracks,
  };
}

// ── Audible (scrape) ──────────────────────────────────────────────────────

/** Audible author page → { name, coverUrl }. */
async function audibleAuthorMeta(externalId) {
  const html = await getText(`${AUDIBLE}/author/${encodeURIComponent(externalId)}`);
  if (!html) return null;
  let name = metaContent(html, 'og:title');
  if (name) {
    name = name.split('|')[0].split('\u2013')[0].split('\u2014')[0].trim() || null;
  }
  return { name, coverUrl: metaContent(html, 'og:image') };
}

/** Audible product (book / podcast) page → { title, description, coverUrl }. */
async function audibleProductMeta(externalId) {
  const html = await getText(`${AUDIBLE}/pd/${encodeURIComponent(externalId)}`);
  if (!html) return null;
  let title = metaContent(html, 'og:title');
  if (title) title = title.split('|')[0].trim().replace(/\s+Audiobook$/i, '').trim() || null;
  return {
    title,
    description: metaContent(html, 'og:description'),
    coverUrl: metaContent(html, 'og:image'),
  };
}

/** Search Audible for an author → { external_id, url } or null. */
async function audibleSearchAuthor(name) {
  const html = await getText(`${AUDIBLE}/search?keywords=${encodeURIComponent(name)}`);
  if (!html) return null;
  const m = html.match(/\/author\/(?:[^/"']+\/)?([A-Z0-9]{10})/);
  if (!m) return null;
  return { source: 'Audible', kind: 'author', external_id: m[1], url: `https://www.audible.com/author/${m[1]}` };
}

/** Search Audible for a book → { external_id, url } or null.
 *
 * Book results are linked as /pd/<slug>/<ASIN>. Podcasts use a different result
 * shape and have their own searcher (audibleSearchPodcast) — this one stays
 * book-only so the audiobook path cannot change. */
async function audibleSearchTitle(name) {
  const html = await getText(`${AUDIBLE}/search?keywords=${encodeURIComponent(name)}`);
  if (!html) return null;
  const m = html.match(/\/pd\/(?:[^/"']+\/)?([A-Z0-9]{10})/);
  if (!m) return null;
  return { source: 'Audible', kind: 'product', external_id: m[1], url: `https://www.audible.com/pd/${m[1]}` };
}

/** Search Audible for a podcast → { external_id, url } or null.
 *
 * Podcast search results are linked as /podcast/<slug>/<ASIN>, not /pd/…, so
 * the book pattern never matches them. The ASIN itself is the same kind of id;
 * only the URL path differs. */
async function audibleSearchPodcast(name) {
  const html = await getText(`${AUDIBLE}/search?keywords=${encodeURIComponent(name)}`);
  if (!html) return null;
  const m = html.match(/\/podcast\/(?:[^/"']+\/)?([A-Z0-9]{10})/);
  if (!m) return null;
  return { source: 'Audible', kind: 'product', external_id: m[1], url: `https://www.audible.com/podcast/${m[1]}` };
}

module.exports = {
  sleep,
  deezerSearchArtist,
  deezerSearchAlbum,
  deezerArtistMeta,
  deezerAlbumMeta,
  audibleAuthorMeta,
  audibleProductMeta,
  audibleSearchAuthor,
  audibleSearchTitle,
  audibleSearchPodcast,
};
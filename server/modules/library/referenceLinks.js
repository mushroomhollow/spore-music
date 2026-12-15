// ─── External reference links ──────────────────────────────────
// One table per linked entity type, all with the same shape. A row records an
// external URL, the source it belongs to ('Deezer' | 'Audible'), and the id
// parsed out of that URL. The library scan reads these to fetch cover images
// and metadata for entities that already exist on disk.
//
// Music   → Deezer   (artist, album)
// Books   → Audible  (author, book)
// Podcast → Audible  (podcast)

const pool = require('../../db/pool');

const SOURCE_DEEZER = 'Deezer';
const SOURCE_AUDIBLE = 'Audible';

const TABLES = {
  artist: { table: 'artist_external_ids', fk: 'artist_id' },
  album: { table: 'album_external_ids', fk: 'album_id' },
  author: { table: 'author_external_ids', fk: 'author_id' },
  book: { table: 'book_external_ids', fk: 'book_id' },
  podcast: { table: 'podcast_external_ids', fk: 'podcast_id' },
};

function meta(entityType) {
  const m = TABLES[entityType];
  if (!m) throw new Error(`Unknown reference entity type: ${entityType}`);
  return m;
}

/** All links for an entity, ordered by source. */
async function getLinks(entityType, entityId) {
  const { table, fk } = meta(entityType);
  const r = await pool.query(
    `SELECT id, source, url, external_id, label
       FROM ${table} WHERE ${fk} = $1 ORDER BY source, label`,
    [entityId]
  );
  return r.rows;
}

/** The single link for an entity from one source, or null. */
async function getLink(entityType, entityId, source) {
  const { table, fk } = meta(entityType);
  const r = await pool.query(
    `SELECT id, source, url, external_id, label
       FROM ${table} WHERE ${fk} = $1 AND source = $2 ORDER BY created_at LIMIT 1`,
    [entityId, source]
  );
  return r.rows[0] || null;
}

/** Insert or replace an entity's link for one source. */
async function upsertLink(entityType, entityId, { source, url, external_id }) {
  const { table, fk } = meta(entityType);
  await pool.query(
    `INSERT INTO ${table} (${fk}, source, url, external_id, label)
     VALUES ($1, $2, $3, $4, '')
     ON CONFLICT (${fk}, source, label)
     DO UPDATE SET url = EXCLUDED.url, external_id = EXCLUDED.external_id, updated_at = NOW()`,
    [entityId, source, url, external_id]
  );
}

/** Remove an entity's link for one source. */
async function deleteLink(entityType, entityId, source) {
  const { table, fk } = meta(entityType);
  await pool.query(
    `DELETE FROM ${table} WHERE ${fk} = $1 AND source = $2`,
    [entityId, source]
  );
}

/**
 * Parse a pasted external URL into { source, kind, external_id }.
 * kind is the URL's own entity class ('artist' | 'album' | 'author' |
 * 'product'); the caller maps it onto the entity being linked.
 * Returns null for an unsupported URL.
 */
function parseReferenceUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl).trim());
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);

  if (host === 'deezer.com') {
    const i = parts.indexOf('artist');
    if (i !== -1 && parts[i + 1]) {
      return { source: SOURCE_DEEZER, kind: 'artist', external_id: parts[i + 1] };
    }
    const j = parts.indexOf('album');
    if (j !== -1 && parts[j + 1]) {
      return { source: SOURCE_DEEZER, kind: 'album', external_id: parts[j + 1] };
    }
    return null;
  }

  if (host === 'audible.com' || host.endsWith('.audible.com')) {
    // Audible puts the ASIN in the final path segment. Shapes:
    //   /author/<ASIN>              /author/<slug>/<ASIN>
    //   /pd/<slug>/<ASIN>           (books)
    //   /podcast/<slug>/<ASIN>      (podcasts)
    const asin = parts[parts.length - 1] || '';
    if (!/^[A-Z0-9]{10}$/i.test(asin)) return null;
    if (parts.includes('author')) return { source: SOURCE_AUDIBLE, kind: 'author', external_id: asin };
    if (parts.includes('podcast')) return { source: SOURCE_AUDIBLE, kind: 'product', external_id: asin };
    if (parts.includes('pd')) return { source: SOURCE_AUDIBLE, kind: 'product', external_id: asin };
    return null;
  }

  return null;
}

/** Build the canonical URL for a stored link. */
function urlFor(source, kind, externalId) {
  if (source === SOURCE_DEEZER) {
    return `https://www.deezer.com/${kind === 'album' ? 'album' : 'artist'}/${externalId}`;
  }
  if (source === SOURCE_AUDIBLE) {
    return kind === 'author'
      ? `https://www.audible.com/author/${externalId}`
      : `https://www.audible.com/pd/${externalId}`;
  }
  return null;
}

module.exports = {
  SOURCE_DEEZER,
  SOURCE_AUDIBLE,
  getLinks,
  getLink,
  upsertLink,
  deleteLink,
  parseReferenceUrl,
  urlFor,
};
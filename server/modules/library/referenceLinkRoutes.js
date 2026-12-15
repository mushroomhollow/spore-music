// ─── Reference-link route handlers (shared) ────────────────────
// Add / remove handlers for the external links, wired into each module's routes
// so the endpoint shape is identical everywhere:
//
//   POST   .../:id/external-id   { url }     → add or replace the link
//   DELETE .../:id/external-id?source=Name   → remove the link
//
// Each entity is tied to one source, and the pasted URL must match it.

const ref = require('./referenceLinks');
const { setMetadataLoaded } = require('./scan/shared');

// entityType → { source, kind }
const EXPECTED = {
  artist: { source: ref.SOURCE_DEEZER, kind: 'artist' },
  album: { source: ref.SOURCE_DEEZER, kind: 'album' },
  author: { source: ref.SOURCE_AUDIBLE, kind: 'author' },
  book: { source: ref.SOURCE_AUDIBLE, kind: 'product' },
  podcast: { source: ref.SOURCE_AUDIBLE, kind: 'product' },
};

// entityType → the table holding its metadata_loaded flag
const ENTITY_TABLE = {
  artist: 'artists',
  album: 'albums',
  author: 'authors',
  book: 'books',
  podcast: 'podcasts',
};

/**
 * Changing an entity's link invalidates its metadata: flag it as not loaded so
 * the next scan reloads it. Nothing is fetched or triggered here — the scan
 * owns all metadata work.
 */
async function invalidateMetadata(entityType, entityId) {
  await setMetadataLoaded(ENTITY_TABLE[entityType], entityId, false);
}

function add(entityType) {
  return async (req, res) => {
    try {
      const expect = EXPECTED[entityType];
      const url = String(req.body.url || '').trim();
      if (!url) return res.status(400).json({ error: 'A URL is required' });

      const parsed = ref.parseReferenceUrl(url);
      if (!parsed) {
        return res.status(400).json({
          error: `Unsupported URL. Expected a ${expect.source} ${expect.kind} link.`,
        });
      }
      if (parsed.source !== expect.source || parsed.kind !== expect.kind) {
        return res.status(400).json({
          error: `Wrong link type. This field takes a ${expect.source} ${expect.kind} URL.`,
        });
      }

      await ref.upsertLink(entityType, req.params.id, {
        source: parsed.source,
        url,
        external_id: parsed.external_id,
      });
      await invalidateMetadata(entityType, req.params.id);
      res.json({ source: parsed.source, external_id: parsed.external_id, url });
    } catch (error) {
      console.error(`[ReferenceLinks] add ${entityType} error:`, error);
      res.status(500).json({ error: 'Failed to save link' });
    }
  };
}

function remove(entityType) {
  return async (req, res) => {
    try {
      const source = req.query.source || (req.body && req.body.source);
      if (!source) return res.status(400).json({ error: 'source is required' });
      await ref.deleteLink(entityType, req.params.id, source);
      await invalidateMetadata(entityType, req.params.id);
      res.json({ success: true });
    } catch (error) {
      console.error(`[ReferenceLinks] remove ${entityType} error:`, error);
      res.status(500).json({ error: 'Failed to delete link' });
    }
  };
}

module.exports = { add, remove, EXPECTED };
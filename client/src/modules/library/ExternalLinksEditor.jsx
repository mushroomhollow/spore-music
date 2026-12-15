import { useState } from 'react';
import { addEntityLink, deleteEntityLink } from './api';

/**
 * Unified external-link editor.
 *
 * Rendered identically on the artist, album, author, book and podcast pages so
 * the UI is the same everywhere; only the descriptive line differs per page.
 * One link per source ('Deezer' for music, 'Audible' for audiobooks/podcasts).
 *
 * @param {Object} props
 * @param {string} props.entityType - 'artist' | 'album' | 'author' | 'book' | 'podcast'
 * @param {string} props.entityId
 * @param {string} props.source - 'Deezer' | 'Audible'
 * @param {Array}  props.links - [{ source, url, external_id }]
 * @param {string} props.description - what this link feeds (page-specific)
 * @param {boolean} props.canEdit
 * @param {Function} props.onChanged - refetch the entity after a change
 * @param {string} [props.placeholder]
 */
export default function ExternalLinksEditor({
  entityType, entityId, source, links = [], description, canEdit, onChanged, placeholder,
}) {
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const link = links.find((l) => l.source === source) || null;

  const save = async () => {
    const value = url.trim();
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      await addEntityLink(entityType, entityId, value);
      setUrl('');
      setAdding(false);
      await onChanged?.();
    } catch (e) {
      setError(e.response?.data?.error || e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteEntityLink(entityType, entityId, source);
      await onChanged?.();
    } catch (e) {
      setError(e.response?.data?.error || e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-1">
      {description && <p className="text-xs text-accent1/70 mb-1">{description}</p>}

      {link ? (
        <div className="flex items-center gap-2 text-xs flex-wrap">
          <span className="font-semibold text-dark">{source}:</span>
          <a
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-dark transition-colors break-all"
          >
            {link.url}
          </a>
          {canEdit && (
            <button
              onClick={remove}
              disabled={busy}
              className="text-danger/60 hover:text-danger transition-colors leading-none"
              title="Remove link"
            >
              ✕
            </button>
          )}
        </div>
      ) : adding ? (
        <div className="flex items-center gap-1">
          <input
            type="text"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') save();
              if (e.key === 'Escape') { setAdding(false); setUrl(''); }
            }}
            placeholder={placeholder || `Paste ${source} URL`}
            className="flex-1 px-2 py-1 text-xs rounded-lg border border-accent2 bg-light text-dark placeholder-accent1/40 outline-none focus:border-accent1"
            autoFocus
          />
          <button
            onClick={save}
            disabled={busy}
            className="px-2 py-1 text-xs rounded-lg bg-accent1 text-light font-bold hover:bg-dark transition-colors disabled:opacity-50"
          >
            Save
          </button>
          <button
            onClick={() => { setAdding(false); setUrl(''); }}
            className="px-2 py-1 text-xs rounded-lg text-accent1 hover:text-danger transition-colors"
          >
            Cancel
          </button>
        </div>
      ) : canEdit ? (
        <button
          onClick={() => setAdding(true)}
          className="text-accent2 hover:text-accent1 underline transition-colors text-xs"
        >
          + Add Link *
        </button>
      ) : (
        <span className="text-xs text-accent1/40">No link</span>
      )}

      {error && <p className="text-xs text-danger mt-1">{error}</p>}
    </div>
  );
}
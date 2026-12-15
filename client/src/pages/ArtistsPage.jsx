import { useState, useEffect, useRef, useCallback } from 'react';
import { fetchArtists, deleteArtist } from '../modules/library/api';
import { Download } from 'lucide-react';
import MediaTile from '../modules/library/MediaTile';
import ConfirmDeleteModal from '../modules/library/ConfirmDeleteModal';

export default function ArtistsPage({ onNavigate, user }) {
  const [artists, setArtists] = useState([]);
  const [artistPage, setArtistPage] = useState(0);
  const [hasMoreArtists, setHasMoreArtists] = useState(true);
  const [loadingArtists, setLoadingArtists] = useState(false);
  const [deleteArtistTarget, setDeleteArtistTarget] = useState(null);
  const [deletingArtist, setDeletingArtist] = useState(false);
  const sentinelRef = useRef(null);
  const isAdmin = user?.role === 'admin';

  // Split artists into those with at least one file on disk (some track has a
  // relative_path) and those with none — either every track lacks a
  // relative_path or the artist has no tracks at all. No-file artists sink to
  // a separate alphabetical section at the bottom labeled "No Files". The
  // server already orders by name, so splitting preserves alphabetical order
  // within each section.
  const artistsWithFiles = artists.filter(a => (a.track_count || 0) - (a.missing_tracks || 0) > 0);
  const artistsNoFiles = artists.filter(a => (a.track_count || 0) - (a.missing_tracks || 0) <= 0);

  const handleDeleteArtist = async () => {
    if (!deleteArtistTarget) return;
    setDeletingArtist(true);
    try {
      await deleteArtist(deleteArtistTarget.id);
      setArtists(prev => prev.filter(a => a.id !== deleteArtistTarget.id));
      setDeleteArtistTarget(null);
    } catch (err) {
      console.error('Failed to delete artist:', err);
      setDeleteArtistTarget(null);
    } finally {
      setDeletingArtist(false);
    }
  };

  // ── Load artists with pagination ─────────────────────
  const loadArtists = useCallback(async (page) => {
    if (loadingArtists || !hasMoreArtists) return;
    setLoadingArtists(true);
    try {
      const data = await fetchArtists({ limit: 50, offset: page * 50 });
      const list = data.artists || data || [];
      if (list.length < 50) setHasMoreArtists(false);
      setArtists(prev => (page === 0 ? list : [...prev, ...list]));
      setArtistPage(page);
    } catch {
      setHasMoreArtists(false);
    } finally {
      setLoadingArtists(false);
    }
  }, [loadingArtists, hasMoreArtists]);

  useEffect(() => {
    loadArtists(0);
  }, []);

  // ── Infinite scroll via IntersectionObserver ─────────
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && hasMoreArtists && !loadingArtists) {
          loadArtists(artistPage + 1);
        }
      },
      { rootMargin: '200px' }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreArtists, loadingArtists, artistPage, loadArtists]);

  return (
    <div className="sm-page">
      <div className="mb-3">
        <h2 className="sm-heading">Artists</h2>
      </div>

      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3">
        {artistsWithFiles.map(artist => (
          <MediaTile
            key={artist.id}
            item={{ ...artist, name: artist.name, type: 'artist', artist_id: artist.id }}
            onNavigate={() => onNavigate('artist', { artistId: artist.id })}
            largeLabel
            badge={artist.missing_tracks > 0 && (
              <div className="absolute bottom-2 left-2 z-10 flex items-center gap-1 rounded-lg bg-black/60 px-1.5 py-1 text-warn leading-none" title="Has missing tracks">
                <Download size={14} />
                <span className="text-[11px] font-bold">{artist.missing_tracks}</span>
              </div>
            )}
            actions={isAdmin ? [
              <button
                key="delete"
                onClick={e => { e.stopPropagation(); setDeleteArtistTarget(artist); }}
                className="p-3 rounded-lg bg-black/60 text-danger hover:text-danger hover:bg-black/80 transition-colors opacity-0 group-hover:opacity-100 text-xl leading-none"
                title="Delete artist"
              >
                ✕*
              </button>,
            ] : []}
          />
        ))}
      </div>

      {/* No-file artists are buffered during lazy loading and only rendered
          once ALL artists with files have finished loading — otherwise a
          no-file artist early in the alphabet would surface before the rest
          of the with-file grid has streamed in. */}
      {!hasMoreArtists && artistsNoFiles.length > 0 && (
        <>
          <h3 className="sm-heading mt-8 mb-3">No Files</h3>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3">
            {artistsNoFiles.map(artist => (
              <MediaTile
                key={artist.id}
                item={{ ...artist, name: artist.name, type: 'artist', artist_id: artist.id }}
                onNavigate={() => onNavigate('artist', { artistId: artist.id })}
                largeLabel
                badge={artist.missing_tracks > 0 && (
                  <div className="absolute bottom-2 left-2 z-10 flex items-center gap-1 rounded-lg bg-black/60 px-1.5 py-1 text-warn leading-none" title="Has missing tracks">
                    <Download size={14} />
                    <span className="text-[11px] font-bold">{artist.missing_tracks}</span>
                  </div>
                )}
                actions={isAdmin ? [
                  <button
                    key="delete"
                    onClick={e => { e.stopPropagation(); setDeleteArtistTarget(artist); }}
                    className="p-3 rounded-lg bg-black/60 text-danger hover:text-danger hover:bg-black/80 transition-colors opacity-0 group-hover:opacity-100 text-xl leading-none"
                    title="Delete artist"
                  >
                    ✕*
                  </button>,
                ] : []}
              />
            ))}
          </div>
        </>
      )}

      {/* Infinite scroll sentinel */}
      {hasMoreArtists && (
        <div ref={sentinelRef} className="flex justify-center py-6">
          <div className="w-6 h-6 border-2 border-accent1 border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {!hasMoreArtists && artists.length > 0 && (
        <p className="text-center text-accent1/50 text-xs py-6">All artists loaded</p>
      )}

      {/* ── Delete Artist Confirmation Modal ── */}
      {deleteArtistTarget && (
        <ConfirmDeleteModal
          title="Delete Artist"
          message={<>Permanently delete <strong>{deleteArtistTarget.name}</strong>? This will remove all albums, tracks, files, and data for this artist.</>}
          busy={deletingArtist}
          onConfirm={handleDeleteArtist}
          onCancel={() => setDeleteArtistTarget(null)}
        />
      )}
    </div>
  );
}
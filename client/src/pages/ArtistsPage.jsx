import { useState, useEffect, useRef, useCallback } from 'react';
import { fetchArtists, fetchArtistQueue, deleteArtist } from '../modules/library/api';
import { Download, Play, Shuffle } from 'lucide-react';
import { usePlayer } from '../modules/player/PlayerContext';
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
  const player = usePlayer();

  // Sort and filter are server-side: the list is paginated, so filtering it here
  // would only ever filter the pages that happen to be loaded.
  const [sortBy, setSortBy] = useState('name');
  const [filterBy, setFilterBy] = useState('all');
  // One seed per random selection, sent with both the list and the queue request so
  // Play plays the order the list is showing. Without it each request draws its own
  // permutation and the two disagree.
  const newSeed = () => Math.random().toString(36).slice(2, 10);
  const [seed, setSeed] = useState(newSeed);
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueError, setQueueError] = useState('');

  // With name order and no filter, artists with nothing playable sink to a "No Files"
  // block at the bottom — the server already ordered by name, so both sections stay
  // alphabetical. Any other sort or filter is one list: a two-section view would
  // contradict "most played" or a random order, and "No Files" is what the filter is
  // for now.
  const splitView = sortBy === 'name' && filterBy === 'all';
  const artistsWithFiles = splitView
    ? artists.filter(a => (a.track_count || 0) - (a.missing_tracks || 0) > 0)
    : artists;
  const artistsNoFiles = splitView
    ? artists.filter(a => (a.track_count || 0) - (a.missing_tracks || 0) <= 0)
    : [];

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

  // ── Play / Shuffle: the whole list, in the order it is currently in ─────
  // The server builds the queue, so nothing here reorders or re-filters it.
  const playAllArtists = async (shuffle) => {
    if (queueBusy) return;
    setQueueBusy(true);
    setQueueError('');
    try {
      const data = await fetchArtistQueue({
        sort: sortBy,
        filter: filterBy,
        shuffle: shuffle ? 1 : 0,
        ...(sortBy === 'random' ? { seed } : {}),
      });
      const list = (data.tracks || []).filter(t => t.relative_path);
      // Silence here is what made a failing request look like a dead button.
      if (list.length === 0) setQueueError('Nothing to play in this list.');
      else player.play(list);
    } catch (err) {
      console.error('Failed to build the artist queue:', err);
      setQueueError('Could not build the queue — the server rejected the request.');
    } finally {
      setQueueBusy(false);
    }
  };

  // ── Load artists with pagination ─────────────────────
  const loadArtists = useCallback(async (page, { reset = false } = {}) => {
    // A new sort or filter must not be dropped because a page happened to be in
    // flight; only ordinary pagination waits its turn.
    if (loadingArtists && !reset) return;
    if (!reset && !hasMoreArtists) return;
    // Random has one page by definition; a race with the scroll observer must not
    // append a second draw of the same library onto it.
    if (sortBy === 'random' && page > 0) return;
    setLoadingArtists(true);
    try {
      const data = await fetchArtists({
        limit: 50,
        offset: page * 50,
        sort: sortBy,
        filter: filterBy,
        ...(sortBy === 'random' ? { seed } : {}),
      });
      const list = data.artists || data || [];
      const total = typeof data.total === 'number' ? data.total : null;
      // A random order has no stable pages: page 2 is a fresh draw, so it repeats
      // artists already on screen. One page, then stop.
      if (sortBy === 'random' || list.length < 50 || (total != null && page * 50 + list.length >= total)) {
        setHasMoreArtists(false);
      }
      setArtists(prev => (page === 0 ? list : [...prev, ...list]));
      setArtistPage(page);
      // deps must include the sort/filter the request was built from
    } catch {
      setHasMoreArtists(false);
    } finally {
      setLoadingArtists(false);
    }
  }, [loadingArtists, hasMoreArtists, sortBy, filterBy, seed]);

  // A new sort or filter is a different list: start again at page zero.
  useEffect(() => {
    setHasMoreArtists(true);
    loadArtists(0, { reset: true });
    // loadArtists changes identity with sortBy/filterBy; this is the intended trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortBy, filterBy, seed]);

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
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="sm-heading">Artists</h2>
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          <select
            value={filterBy}
            onChange={e => setFilterBy(e.target.value)}
            title="Filter artists"
            className="sm-select"
          >
            <option value="all">All artists</option>
            <option value="has_audio">With playable tracks</option>
            <option value="no_audio">No playable tracks</option>
          </select>
          <select
            value={sortBy}
            onChange={e => {
              const next = e.target.value;
              // Set the seed before the sort, so the reload that follows uses it.
              if (next === 'random') setSeed(newSeed());
              setSortBy(next);
            }}
            title="Sort artists"
            className="sm-select"
          >
            <option value="name">Name (A–Z)</option>
            <option value="releases">Newest release first</option>
            <option value="plays">Most played</option>
            <option value="random">Random</option>
          </select>
          <button
            onClick={() => playAllArtists(false)}
            disabled={queueBusy}
            className="sm-play-btn"
            aria-label="Play all artists in this order"
            title="Play all artists in this order"
          >
            <Play size={20} fill="currentColor" />
          </button>
          <button
            onClick={() => playAllArtists(true)}
            disabled={queueBusy}
            className="sm-shuffle-btn"
            aria-label="Shuffle all artists"
            title="Shuffle all artists"
          >
            <Shuffle size={20} />
          </button>
        </div>
      </div>

      {queueError && (
        <p className="text-danger text-xs mb-3" role="status">{queueError}</p>
      )}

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
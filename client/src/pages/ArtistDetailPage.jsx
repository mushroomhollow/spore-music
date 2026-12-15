import { useState, useEffect, useRef } from 'react';
import { ArrowLeft, Shuffle, Trash2, Star, Download } from 'lucide-react';
import { fetchArtist, fetchTracks, deleteArtist, deleteAlbum, addArtistAlias, deleteArtistAlias, trackAlbumPlay, setAlbumFavorite } from '../modules/library/api';
import { usePlayer } from '../modules/player/PlayerContext';
import { getTileColor } from '../utils/theme';
import MediaTile from '../modules/library/MediaTile';
import AddNameModal from '../modules/library/AddNameModal';
import ConfirmDeleteModal from '../modules/library/ConfirmDeleteModal';
import ExternalLinksEditor from '../modules/library/ExternalLinksEditor';
import ScanStatusLine from '../modules/library/ScanStatusLine';
import useScanStatus from '../modules/library/useScanStatus';

export default function ArtistDetailPage({ artistId, onNavigate, user }) {
  const [artist, setArtist] = useState(null);
  const [albums, setAlbums] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [shuffling, setShuffling] = useState(false);
  const [deleteAlbumTarget, setDeleteAlbumTarget] = useState(null);
  const [deleteArtistTarget, setDeleteArtistTarget] = useState(null);
  const [showAliasModal, setShowAliasModal] = useState(false);
  const player = usePlayer();
  const colorCache = useRef({});
  const scrollRef = useRef(null);
  const isAdmin = user?.role === 'admin';
  const { statuses } = useScanStatus();

  const load = () => {
    if (!artistId) return Promise.resolve();
    return fetchArtist(artistId)
      .then(data => {
        setArtist(data.artist || data);
        setAlbums(data.albums || []);
      })
      .catch(err => {
        console.error('Failed to load artist:', err);
        setError('Could not load artist details.');
      });
  };

  useEffect(() => {
    setLoading(true);
    setError(null);
    load().finally(() => setLoading(false));
  }, [artistId]);

  // Reset scroll to top when artist changes
  useEffect(() => {
    if (!loading && scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [artistId, loading]);

  const handleShufflePlay = async () => {
    if (shuffling) return;
    setShuffling(true);
    try {
      const data = await fetchTracks({ artist_id: artistId, limit: 999 });
      const list = data.tracks || data || [];
      if (list.length === 0) return;

      // Fisher-Yates shuffle
      const shuffled = [...list];
      for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }

      player.play(shuffled);
    } catch (err) {
      console.error('Failed to fetch tracks for shuffle:', err);
    } finally {
      setShuffling(false);
    }
  };

  const handleAddAlias = async (name) => {
    if (!name.trim()) return;
    try {
      await addArtistAlias(artist.id, name.trim());
      setShowAliasModal(false);
      fetchArtist(artist.id).then(data => setArtist(data.artist || data));
    } catch (err) {
      console.error('Failed to add alias:', err);
    }
  };

  const handleDeleteAlias = async (alias) => {
    try {
      await deleteArtistAlias(artist.id, alias);
      fetchArtist(artist.id).then(data => setArtist(data.artist || data));
    } catch (err) {
      console.error('Failed to delete alias:', err);
    }
  };

  const handleDeleteAlbum = async () => {
    if (!deleteAlbumTarget) return;
    try {
      await deleteAlbum(deleteAlbumTarget.id);
      setAlbums(prev => prev.filter(a => a.id !== deleteAlbumTarget.id));
      setDeleteAlbumTarget(null);
    } catch (err) {
      console.error('Failed to delete album:', err);
      setDeleteAlbumTarget(null);
    }
  };

  const handleDeleteArtist = async () => {
    if (!deleteArtistTarget) return;
    try {
      await deleteArtist(deleteArtistTarget.id);
      setDeleteArtistTarget(null);
      onNavigate('dashboard');
    } catch (err) {
      console.error('Failed to delete artist:', err);
      setDeleteArtistTarget(null);
    }
  };

  const handleToggleFavorite = async (album, e) => {
    e.stopPropagation();
    const next = !album.favorited_at;
    try {
      await setAlbumFavorite(album.id, next);
      setAlbums(prev => prev.map(x => x.id === album.id
        ? { ...x, favorited_at: next ? new Date().toISOString() : null } : x));
    } catch (err) {
      console.error('Failed to update favorite:', err);
    }
  };

  const handlePlayAlbum = async (albumId, e) => {
    e.stopPropagation();
    try {
      const data = await fetchTracks({ album_id: albumId, limit: 999 });
      const list = ((data.tracks || data || [])
        .filter(t => t.relative_path)
        .sort((a, b) => (a.disc_number || 1) - (b.disc_number || 1) || (a.track_number || 0) - (b.track_number || 0) || (a.title || '').localeCompare(b.title || '')));
      if (list.length > 0) {
        player.play(list);
        trackAlbumPlay(albumId).catch(() => {});
      }
    } catch (err) {
      console.error('Failed to play album:', err);
    }
  };

  const getColor = (id) => {
    if (!colorCache.current[id]) {
      colorCache.current[id] = getTileColor(id);
    }
    return colorCache.current[id];
  };

  if (loading) {
    return (
      <div className="sm-loading">
        Loading artist...
      </div>
    );
  }

  if (error || !artist) {
    return (
      <div className="sm-error-state">
        <p className="text-danger text-sm">{error || 'Artist not found.'}</p>
        <button
          onClick={() => onNavigate('dashboard')}
          className="sm-btn-primary"
        >
          <ArrowLeft size={16} /> Back
        </button>
      </div>
    );
  }

  return (
    <div className="sm-page" ref={scrollRef}>
      {/* Back button */}
      <div className="sm-breadcrumb">
        <span className="text-dark">{artist.name}</span>
      </div>

      <ScanStatusLine library="music" dirPrefix={artist.name} statuses={statuses} />

      {/* Header */}
      <div className="flex gap-6 mb-6">
        {artist.has_cover_art ? (
          <div
            className="w-32 h-32 md:w-40 md:h-40 rounded-2xl shrink-0 bg-cover bg-center shadow-lg"
            style={{ backgroundImage: `url(/api/images/artist/${artist.id})` }}
          />
        ) : (
          <div
            className="w-32 h-32 md:w-40 md:h-40 rounded-2xl shrink-0 shadow-lg"
            style={{ backgroundColor: getColor(artist.id) }}
          />
        )}
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-dark mb-1 inline">{artist.name}</h1>
          {isAdmin && (
          <button
            onClick={() => setShowAliasModal(true)}
            className="align-middle ml-1.5 p-1 rounded-lg text-accent2 hover:text-accent1 hover:bg-accent1/10 transition-colors leading-none"
            title="Add alias"
          >+*</button>
          )}
          {artist.aliases?.length > 0 && (
            <div className="flex flex-col gap-0.5 mb-1">
              {artist.aliases.map(alias => (
                <span key={alias} className="text-sm text-accent1 flex items-center gap-1.5">
                  <span>Also known as: {alias}</span>
                  {isAdmin && (
                  <button
                    onClick={() => handleDeleteAlias(alias)}
                    className="text-danger/50 hover:text-danger transition-colors leading-none text-xs"
                    title="Remove alias"
                  >✕*</button>
                  )}
                </span>
              ))}
            </div>
          )}
          <div className="flex flex-col gap-0.5 mt-1 text-accent1 text-xs">
            <span>{albums.length} album{albums.length !== 1 ? 's' : ''}</span>
          </div>
          <div className="flex flex-col gap-0.5 mt-1 text-accent1 text-xs">
            <ExternalLinksEditor
              entityType="artist"
              entityId={artist.id}
              source="Deezer"
              links={artist.external_links || []}
              description="The Deezer link is used to fetch this artist's image."
              canEdit={isAdmin}
              onChanged={load}
              placeholder="Paste Deezer artist URL"
            />
          </div>
        </div>
      </div>

      {/* Shuffle Play / Delete Artist */}
      <div className="flex items-center gap-3 mb-6">
        <button
          onClick={handleShufflePlay}
          disabled={shuffling}
          className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-warn text-light font-bold text-sm hover:bg-dark transition-colors shadow-md disabled:opacity-50"
        >
          <Shuffle size={16} />
          {shuffling ? 'Loading...' : 'Shuffle Play'}
        </button>
        {isAdmin && (
          <button
            onClick={() => setDeleteArtistTarget(artist)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl sm-btn-danger-soft shadow-md"
          >
            <Trash2 size={16} />
            Delete Artist *
          </button>
        )}
      </div>

      {/* Albums grid */}
      <h2 className="text-sm font-bold text-dark mb-3 uppercase tracking-wider">Albums</h2>
      {albums.length === 0 ? (
        <p className="text-accent1/50 text-sm">No albums found for this artist.</p>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3">
          {albums.map(album => (
            <MediaTile
              key={album.id}
              item={{ ...album, name: album.title, artist_name: artist.name, type: 'album' }}
              onNavigate={() => onNavigate('album', { albumId: album.id })}
              onPlay={(item, e) => handlePlayAlbum(item.id, e)}
              bottomSub={
                <span className="hidden md:block text-[10px] text-accent2/70 leading-tight">
                  {album.track_count} track{album.track_count !== 1 ? 's' : ''}
                </span>
              }
              badge={album.missing_tracks > 0 && (
                <div className="absolute bottom-2 right-2 z-10 flex items-center gap-1 rounded-lg bg-black/60 px-1.5 py-1 text-warn leading-none" title="Has missing tracks">
                  <Download size={14} />
                  <span className="text-[11px] font-bold">{album.missing_tracks}</span>
                </div>
              )}
              actions={[
                <button
                  key="fav"
                  onClick={e => handleToggleFavorite(album, e)}
                  className={`p-2 rounded-lg bg-black/60 transition-colors leading-none ${
                    album.favorited_at
                      ? 'text-warn hover:text-warn hover:bg-black/80'
                      : 'text-accent2 hover:text-light hover:bg-black/80'
                  }`}
                  title={album.favorited_at ? 'Remove from favorites' : 'Add to favorites'}
                ><Star size={14} fill={album.favorited_at ? 'currentColor' : 'none'} /></button>,
                ...(isAdmin ? [
                  <button
                    key="delete"
                    onClick={e => { e.stopPropagation(); setDeleteAlbumTarget(album); }}
                    className="p-2 rounded-lg bg-black/60 text-danger hover:text-danger hover:bg-black/80 transition-colors text-xl leading-none"
                    title="Delete album"
                  >✕*</button>,
                ] : []),
              ]}
            />
          ))}
        </div>
      )}

      {/* ── Delete Artist Confirmation Modal ── */}
      {deleteArtistTarget && (
        <ConfirmDeleteModal
          title="Delete Artist"
          message={<>Permanently delete <strong>{deleteArtistTarget.name}</strong>?
            This will remove the artist and ALL their albums and tracks from your library.</>}
          onConfirm={handleDeleteArtist}
          onCancel={() => setDeleteArtistTarget(null)}
        />
      )}
      {/* ── Delete Album Confirmation Modal ── */}
      {deleteAlbumTarget && (
        <ConfirmDeleteModal
          title="Delete Album"
          message={<>Permanently delete <strong>{deleteAlbumTarget.title}</strong>?
            This will remove all tracks and files in this album.</>}
          onConfirm={handleDeleteAlbum}
          onCancel={() => setDeleteAlbumTarget(null)}
        />
      )}
      {/* ── Alias Add Modal ── */}
      {showAliasModal && (
        <AddNameModal
          title="Add Alias"
          description={<>Another name for <strong>{artist.name}</strong></>}
          placeholder="Enter alias..."
          submitLabel="Save"
          onSubmit={handleAddAlias}
          onClose={() => setShowAliasModal(false)}
        />
      )}
    </div>
  );
}
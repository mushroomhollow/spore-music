import React, { useState, useEffect } from 'react';
import { ArrowLeft, Play, Plus, Trash2, Star, Shuffle } from 'lucide-react';
import { fetchAlbum, fetchTracks, trackAlbumPlay, trackTrackPlay, deleteTrackFile, deleteAlbum, setAlbumFavorite, setTrackFavorite } from '../modules/library/api';
import { usePlayer } from '../modules/player/PlayerContext';
import PlaylistPickerModal from '../modules/library/PlaylistPickerModal';
import MediaListRow from '../modules/library/MediaListRow';
import ConfirmDeleteModal from '../modules/library/ConfirmDeleteModal';
import ExternalLinksEditor from '../modules/library/ExternalLinksEditor';
import ScanStatusLine from '../modules/library/ScanStatusLine';
import useScanStatus from '../modules/library/useScanStatus';
import { coverFallback, getTileColor } from '../utils/theme';

import { formatDuration } from '../utils/formatDuration';

function sortTracks(list) {
  const sorted = (list || []).slice();
  sorted.sort((a, b) => {
    const disc = (a.disc_number || 1) - (b.disc_number || 1);
    if (disc !== 0) return disc;
    const tn = (a.track_number || 0) - (b.track_number || 0);
    if (tn !== 0) return tn;
    return (a.title || '').localeCompare(b.title || '');
  });
  return sorted;
}

export default function AlbumDetailPage({ albumId, onNavigate, playlists, refreshPlaylists, user }) {
  const [album, setAlbum] = useState(null);
  const [tracks, setTracks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedTrack, setSelectedTrack] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteAlbumTarget, setDeleteAlbumTarget] = useState(null);
  const [externalLinks, setExternalLinks] = useState([]);
  const player = usePlayer();
  const isAdmin = user?.role === 'admin';
  const { statuses } = useScanStatus();

  const loadAlbum = () =>
    Promise.all([
      fetchAlbum(albumId),
      fetchTracks({ album_id: albumId, limit: 999 }),
    ])
      .then(([albumData, tracksData]) => {
        setAlbum(albumData.album || albumData);
        setExternalLinks(albumData.external_links || []);
        setTracks(sortTracks(tracksData.tracks || tracksData || []));
      })
      .catch(err => {
        console.error('Failed to load album:', err);
        setError('Could not load album details.');
      });

  useEffect(() => {
    if (!albumId) return;
    setLoading(true);
    setError(null);
    loadAlbum().finally(() => setLoading(false));
  }, [albumId]);

  const handlePlayAll = () => {
    const available = tracks.filter(t => t.relative_path);
    if (available.length > 0) {
      player.play(available);
      trackAlbumPlay(albumId).then(() => refreshPlaylists?.()).catch(() => {});
    }
  };

  const handleShufflePlay = async () => {
    try {
      // The server decides the order (shuffle=1); nothing here permutes.
      const data = await fetchTracks({ album_id: albumId, shuffle: 1, limit: 500 });
      const available = (data.tracks || []).filter(t => t.relative_path);
      if (available.length === 0) return;
      player.play(available);
      trackAlbumPlay(albumId).then(() => refreshPlaylists?.()).catch(() => {});
    } catch (err) {
      console.error('Failed to fetch shuffled album tracks:', err);
    }
  };

  const handleToggleFavorite = async () => {
    const next = !album.favorited_at;
    try {
      await setAlbumFavorite(albumId, next);
      setAlbum(prev => ({ ...prev, favorited_at: next ? new Date().toISOString() : null }));
    } catch (err) {
      console.error('Failed to update favorite:', err);
    }
  };

  const handleToggleTrackFavorite = async (track) => {
    const next = !track.favorited_at;
    try {
      await setTrackFavorite(track.id, next);
      setTracks(prev => prev.map(x => x.id === track.id
        ? { ...x, favorited_at: next ? new Date().toISOString() : null } : x));
    } catch (err) {
      console.error('Failed to update track favorite:', err);
    }
  };

  const handleDeleteFile = async () => {
    if (!deleteTarget) return;
    try {
      await deleteTrackFile(deleteTarget.id);
      setTracks(prev => prev.filter(t => t.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      console.error('Failed to delete:', err);
      setDeleteTarget(null);
    }
  };

  const handleDeleteAlbum = async () => {
    if (!deleteAlbumTarget) return;
    try {
      await deleteAlbum(deleteAlbumTarget.id);
      setDeleteAlbumTarget(null);
      onNavigate('artist', { artistId: deleteAlbumTarget.artist_id });
    } catch (err) {
      console.error('Failed to delete album:', err);
      setDeleteAlbumTarget(null);
    }
  };

  const coverColor = () => album ? getTileColor(album.id) : coverFallback();

  if (loading) {
    return (
      <div className="sm-loading">
        Loading album...
      </div>
    );
  }

  if (error || !album) {
    return (
      <div className="sm-error-state">
        <p className="text-danger text-sm">{error || 'Album not found.'}</p>
        <button
          onClick={() => onNavigate('dashboard')}
          className="flex items-center gap-1.5 text-accent1 hover:text-dark transition-colors text-sm font-semibold mb-4"
        >
          <ArrowLeft size={16} /> Back
        </button>
      </div>
    );
  }

  return (
    <div className="sm-page">
      <div className="sm-breadcrumb">
        <button
          onClick={() => onNavigate('artist', { artistId: album.artist_id })}
          className="hover:text-dark transition-colors"
        >
          {album.artist_name}
        </button>
        <span className="mx-1.5 text-accent1/50">›</span>
        <span className="text-dark">{album.title}</span>
      </div>

      <ScanStatusLine library="music" dirPrefix={album.artist_name ? `${album.artist_name}/` : null} statuses={statuses} />

      {/* Desktop: flex row, Mobile: single column */}
      <div className="sm-two-col">
        {/* Left column — track info and list */}
        <div className="flex-1 min-w-0 md:max-w-2xl">
          {/* Header */}
          <div className="mb-6">
            <h1 className="text-2xl font-bold text-dark mb-1">{album.title}</h1>
            {album.artist_name && (
              <button
                onClick={() => onNavigate('artist', { artistId: album.artist_id })}
                className="text-accent1 hover:text-dark transition-colors font-semibold text-sm"
              >
                {album.artist_name}
              </button>
            )}
            <div className="flex items-center gap-3 mt-2 text-accent1 text-xs">
              {album.year && <span>{album.year}</span>}
              <span>{tracks.length} track{tracks.length !== 1 ? 's' : ''}</span>
            </div>
            <div className="mt-1 text-accent1 text-xs">
              <ExternalLinksEditor
                entityType="album"
                entityId={album.id}
                source="Deezer"
                links={externalLinks}
                description="The Deezer link is used to fetch this album's cover."
                canEdit={isAdmin}
                onChanged={loadAlbum}
                placeholder="Paste Deezer album URL"
              />
            </div>
          </div>

          {/* Add to Favorites */}
          <div className="mb-4">
            <button
              onClick={handleToggleFavorite}
              className={`flex items-center gap-2 px-4 py-2 rounded-xl font-bold text-sm border transition-colors ${
                album.favorited_at
                  ? 'bg-warn text-light border-warn hover:bg-warn/80'
                  : 'bg-accent1/10 text-warn border-warn/40 hover:bg-warn/10'
              }`}
            >
              <Star size={16} fill={album.favorited_at ? 'currentColor' : 'none'} />
              {album.favorited_at ? 'Favorited' : 'Add to Favorites'}
            </button>
          </div>

          {/* Delete Album (mobile only) */}
          {isAdmin && (
            <div className="mb-4 md:hidden">
              <button
                onClick={() => setDeleteAlbumTarget(album)}
                className="flex items-center gap-2 px-4 py-2 rounded-xl sm-btn-danger-soft"
              >
                <Trash2 size={16} />
                Delete Album *
              </button>
            </div>
          )}

          {/* Play All + Shuffle */}
          {tracks.length > 0 && (
            <div className="flex items-center gap-2 mb-6">
              <button
                onClick={handlePlayAll}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm shadow-md transition-colors bg-accent1 text-light hover:bg-dark"
              >
                <Play size={16} fill="currentColor" /> Play All
              </button>
              <button
                onClick={handleShufflePlay}
                className="sm-shuffle-btn"
                aria-label="Shuffle"
                title="Shuffle"
              >
                <Shuffle size={20} />
              </button>
            </div>
          )}

          {/* Track list */}
          <div className="space-y-1">
            {tracks.map((track, idx) => {
              const showDiscHeader = idx > 0 && track.disc_number && track.disc_number !== tracks[idx - 1].disc_number;
              return (
              <React.Fragment key={track.id}>
                {showDiscHeader && (
                  <div className="flex items-center gap-2 px-3 py-3 mt-4">
                    <span className="text-xs font-bold text-accent1 uppercase tracking-wider">Disc {track.disc_number}</span>
                    <div className="flex-1 h-px bg-accent2/30" />
                  </div>
                )}
              <MediaListRow
                index={idx + 1}
                title={track.title}
                meta={!track.relative_path
                  ? <span className="text-danger/60">unavailable — no file</span>
                  : track.artist_name
                    ? <span className="text-accent1">{track.artist_name}</span>
                    : null}
                duration={formatDuration(track.duration_seconds, '--:--')}
                dimmed={!track.relative_path}
                onClick={() => onNavigate('track', { trackId: track.id })}
                actions={[
                  {
                    key: 'play',
                    icon: <Play size={16} fill="currentColor" />,
                    title: 'Play track',
                    tone: 'accent',
                    hidden: !track.relative_path,
                    onClick: () => {
                      player.play(track);
                      trackTrackPlay(track.id).catch(() => {});
                    },
                  },
                  {
                    key: 'playlist',
                    icon: <Plus size={16} />,
                    title: 'Add to playlist',
                    tone: 'accent2',
                    onClick: () => setSelectedTrack(track),
                  },
                  {
                    key: 'fav',
                    icon: <Star size={16} fill={track.favorited_at ? 'currentColor' : 'none'} />,
                    title: track.favorited_at ? 'Remove from favorites' : 'Add to favorites',
                    tone: track.favorited_at ? 'warn' : 'muted',
                    onClick: () => handleToggleTrackFavorite(track),
                  },
                  ...(isAdmin ? [{
                    key: 'delete',
                    icon: <><Trash2 size={16} /><span className="ml-0.5 text-[10px] leading-none">*</span></>,
                    title: 'Delete track file',
                    tone: 'danger',
                    onClick: () => setDeleteTarget(track),
                  }] : []),
                ]}
              />
              </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* Right column — album cover (desktop only) */}
        <div className="sm-cover-card">
          <div
            className="aspect-square rounded-2xl shadow-xl bg-cover bg-center"
            style={{
              backgroundImage: album.has_cover_art ? `url(/api/images/album/${album.id})` :
                               album.artist_id ? `url(/api/images/artist/${album.artist_id})` : undefined,
              backgroundColor: album.has_cover_art || album.artist_id ? undefined : coverColor(),
            }}
          />
        </div>
      </div>

      {/* ── Add to Playlist Modal ── */}
      <PlaylistPickerModal
        trackId={selectedTrack?.id}
        playlists={playlists}
        open={!!selectedTrack}
        onClose={() => setSelectedTrack(null)}
        refreshPlaylists={refreshPlaylists}
      />

      {/* ── Delete Confirmation ── */}
      {deleteTarget && (
        <ConfirmDeleteModal
          title="Delete File"
          message={<>Permanently delete <strong>{deleteTarget.title}</strong>?
            This will remove the file and the track from your library.</>}
          onConfirm={handleDeleteFile}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      {/* ── Delete Album Confirmation ── */}
      {deleteAlbumTarget && (
        <ConfirmDeleteModal
          title="Delete Album"
          message={<>Permanently delete <strong>{deleteAlbumTarget.title}</strong>?
            This will remove all tracks and files in this album.</>}
          onConfirm={handleDeleteAlbum}
          onCancel={() => setDeleteAlbumTarget(null)}
        />
      )}
    </div>
  );
}
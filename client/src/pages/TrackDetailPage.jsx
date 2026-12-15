import { useState, useEffect } from 'react';
import { Play, Plus, Trash2, Star } from 'lucide-react';
import { fetchTrack, deleteTrackFile, trackTrackPlay, setTrackFavorite } from '../modules/library/api';
import { usePlayer } from '../modules/player/PlayerContext';
import PlaylistPickerModal from '../modules/library/PlaylistPickerModal';
import ConfirmDeleteModal from '../modules/library/ConfirmDeleteModal';
import { coverFallback } from '../utils/theme';

import { formatDuration } from '../utils/formatDuration';

export default function TrackDetailPage({ trackId, onNavigate, playlists, refreshPlaylists }) {
  const [track, setTrack] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showPlaylistModal, setShowPlaylistModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const player = usePlayer();

  useEffect(() => {
    if (!trackId) return;
    setLoading(true);
    setError(null);

    // Fetch single track by ID
    fetchTrack(trackId)
      .then(data => {
        const found = data.track || data;
        if (found && found.id) {
          setTrack(found);
        } else {
          setError('Track not found.');
        }
      })
      .catch(err => {
        console.error('Failed to load track:', err);
        setError('Could not load track details.');
      })
      .finally(() => setLoading(false));
  }, [trackId]);

  const handlePlay = () => {
    if (track) {
      player.play(track);
      trackTrackPlay(track.id).catch(() => {});
    }
  };

  const handleDeleteFile = async () => {
    if (!deleteTarget) return;
    try {
      await deleteTrackFile(deleteTarget.id);
      setDeleteTarget(null);
    } catch (err) {
      console.error('Failed to delete:', err);
      setDeleteTarget(null);
    }
  };

  const handleToggleFavorite = async () => {
    const next = !track.favorited_at;
    try {
      await setTrackFavorite(track.id, next);
      setTrack(prev => ({ ...prev, favorited_at: next ? new Date().toISOString() : null }));
    } catch (err) {
      console.error('Failed to update favorite:', err);
    }
  };

  if (loading) {
    return (
      <div className="sm-loading">
        Loading track...
      </div>
    );
  }

  if (error || !track) {
    return (
      <div className="sm-error-state">
        <p className="text-danger text-sm">{error || 'Track not found.'}</p>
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
    <div className="sm-page">
      <div className="sm-breadcrumb">
        {track.artist_name && (
          <>
            <button
              onClick={() => onNavigate('artist', { artistId: track.artist_id })}
              className="hover:text-dark transition-colors"
            >
              {track.artist_name}
            </button>
            <span className="mx-1.5 text-accent1/50">›</span>
          </>
        )}
        {track.album_title && (
          <>
            <button
              onClick={() => onNavigate('album', { albumId: track.album_id })}
              className="hover:text-dark transition-colors"
            >
              {track.album_title}
            </button>
            <span className="mx-1.5 text-accent1/50">›</span>
          </>
        )}
        <span className="text-dark">{track.title}</span>
      </div>

      <div className="sm-two-col">
        {/* Left column — track info */}
        <div className="flex-1 min-w-0 md:max-w-2xl">
          <div className="mb-6">
            <h1 className="text-2xl font-bold text-dark mb-2">{track.title}</h1>

            {track.artist_name && (
              <p className="mb-1">
                <span className="text-accent1 text-xs font-semibold">Artist: </span>
                <button
                  onClick={() => onNavigate('artist', { artistId: track.artist_id })}
                  className="text-accent1 hover:text-dark transition-colors font-semibold text-sm"
                >
                  {track.artist_name}
                </button>
              </p>
            )}

            {track.album_title && (
              <p className="mb-1">
                <span className="text-accent1 text-xs font-semibold">Album: </span>
                <button
                  onClick={() => onNavigate('album', { albumId: track.album_id })}
                  className="text-accent1 hover:text-dark transition-colors font-semibold text-sm"
                >
                  {track.album_title}
                </button>
              </p>
            )}

            <div className="flex items-center gap-4 mt-2 text-accent1 text-xs">
              <span>Duration: {formatDuration(track.duration_seconds, '--:--')}</span>
              {track.file_format && <span>Format: {track.file_format.toUpperCase()}</span>}
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-3">
            <button
              onClick={handlePlay}
              className="sm-btn-primary-lg"
            >
              <Play size={16} fill="currentColor" /> Play
            </button>
            <button
              onClick={handleToggleFavorite}
              className={`flex items-center gap-2 px-5 py-2.5 rounded-xl font-bold text-sm border-2 transition-colors ${
                track.favorited_at
                  ? 'bg-warn text-light border-warn hover:bg-warn/80'
                  : 'border-warn/40 text-warn hover:bg-warn/10'
              }`}
            >
              <Star size={16} fill={track.favorited_at ? 'currentColor' : 'none'} />
              {track.favorited_at ? 'Favorited' : 'Favorite'}
            </button>
            <button
              onClick={() => setShowPlaylistModal(true)}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl border-2 border-accent2 text-accent1 font-bold text-sm hover:bg-accent2/20 transition-colors"
            >
              <Plus size={16} /> Add to Playlist
            </button>
            <button
              onClick={() => setDeleteTarget(track)}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl border-2 border-danger/40 text-danger font-bold text-sm hover:bg-danger/10 transition-colors"
            >
              <Trash2 size={16} /> Delete File
            </button>
          </div>
        </div>

        {/* Right column — artist cover image (desktop) */}
        <div className="sm-cover-card">
          <div
            className="aspect-square rounded-2xl shadow-xl bg-cover bg-center"
            style={{
              backgroundImage: track.album_has_cover ? `url(/api/images/album/${track.album_id})` :
                               track.artist_id ? `url(/api/images/artist/${track.artist_id})` : undefined,
              backgroundColor: track.album_has_cover || track.artist_id ? undefined : coverFallback(),
            }}
          />
        </div>
      </div>

      {/* ── Add to Playlist Modal ── */}
      <PlaylistPickerModal
        trackId={trackId}
        playlists={playlists}
        open={showPlaylistModal}
        onClose={() => { setShowPlaylistModal(false); }}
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
    </div>
  );
}

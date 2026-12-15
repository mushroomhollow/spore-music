import { useState, useEffect } from 'react';
import { Play, Shuffle, X } from 'lucide-react';
import { fetchPlaylist, trackPlaylistPlay, removeTrackFromPlaylist } from '../api/playlists';
import { usePlayer } from '../modules/player/PlayerContext';

import { formatDuration } from '../utils/formatDuration';

export default function PlaylistDetailPage({ playlistId, onNavigate, refreshPlaylists }) {
  const [playlist, setPlaylist] = useState(null);
  const [tracks, setTracks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const player = usePlayer();

  useEffect(() => {
    if (!playlistId) return;
    setLoading(true);
    setError(null);

    fetchPlaylist(playlistId)
      .then(data => {
        const pl = data.playlist || data;
        setPlaylist(pl);
        const rawTracks = data.tracks || [];
        setTracks(Array.isArray(rawTracks) ? rawTracks : []);
      })
      .catch(err => {
        console.error('Failed to load playlist:', err);
        setError('Could not load playlist.');
      })
      .finally(() => setLoading(false));
  }, [playlistId]);

  const handlePlayAll = () => {
    const available = tracks.filter(t => t.relative_path);
    if (available.length > 0) {
      player.play(available);
      trackPlaylistPlay(playlistId).then(() => refreshPlaylists?.()).catch(() => {});
    }
  };

  const handleShufflePlay = async () => {
    try {
      // Ordered by the server (shuffle=1), as on the artist page.
      const data = await fetchPlaylist(playlistId, { shuffle: 1 });
      const available = (data.tracks || []).filter(t => t.relative_path);
      if (available.length === 0) return;
      player.play(available);
      trackPlaylistPlay(playlistId).then(() => refreshPlaylists?.()).catch(() => {});
    } catch (err) {
      console.error('Failed to fetch a shuffled playlist:', err);
    }
  };

  const handleRemoveTrack = async (trackId) => {
    try {
      await removeTrackFromPlaylist(playlistId, trackId);
      setTracks(prev => prev.filter(t => t.id !== trackId));
      refreshPlaylists?.();
    } catch (err) {
      console.error('Failed to remove track:', err);
    }
  };

  if (loading) {
    return (
      <div className="sm-loading">
        Loading playlist...
      </div>
    );
  }

  if (error || !playlist) {
    return (
      <div className="sm-error-state">
        <p className="text-danger text-sm">{error || 'Playlist not found.'}</p>
        <button
          onClick={() => onNavigate('dashboard')}
          className="sm-btn-primary"
        >
          <Play size={16} /> Go to Dashboard
        </button>
      </div>
    );
  }

  return (
    <div className="sm-page">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-dark mb-1">{playlist.name}</h1>
        <div className="flex items-center gap-3 mt-1 text-accent1 text-xs">
          <span>{tracks.length} track{tracks.length !== 1 ? 's' : ''}</span>
        </div>
      </div>

      {/* Play All + Shuffle */}
      {tracks.length > 0 && (
        <div className="flex items-center gap-2 mb-6">
          <button
            onClick={handlePlayAll}
            className="sm-btn-primary-lg"
          >
            <Play size={16} fill="currentColor" /> Play All
          </button>
          <button
            onClick={handleShufflePlay}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-accent2 text-dark font-bold text-sm hover:bg-dark hover:text-surface1 transition-colors shadow-md"
          >
            <Shuffle size={16} /> Shuffle
          </button>
        </div>
      )}

      {/* Track list */}
      {tracks.length === 0 ? (
        <p className="text-accent1/50 text-sm text-center py-8">
          This playlist is empty. Add some tracks to get started.
        </p>
      ) : (
        <div className="md:max-w-2xl space-y-1">
          {tracks.map((track, idx) => (
            <div
              key={track.id || idx}
              className={`flex items-center gap-2 px-3 py-2 rounded-xl hover:bg-accent1/10 transition-colors group ${!track.relative_path ? 'opacity-40' : ''}`}
            >
              <button
                onClick={() => onNavigate('track', { trackId: track.id })}
                className="flex items-center gap-3 flex-1 min-w-0 text-left"
              >
                <span className="text-accent2 text-xs w-6 text-right shrink-0 font-mono">
                  {idx + 1}
                </span>
                <div className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold text-dark truncate">
                    {track.title || track.name}
                  </span>
                  {!track.relative_path && (
                    <span className="text-xs text-danger/60 truncate block">
                      unavailable — no file
                    </span>
                  )}
                  {track.relative_path && track.artist_name && (
                    <span className="text-xs text-accent1 truncate block">
                      {track.artist_name}
                    </span>
                  )}
                </div>
                <span className="sm-row-meta">
                  {formatDuration(track.duration_seconds, '--:--')}
                </span>
              </button>
              <button
                onClick={() => handleRemoveTrack(track.id)}
                className="sm-icon-btn text-danger/60 hover:text-danger hover:bg-danger/10"
                title="Remove from playlist"
              >
                <X size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

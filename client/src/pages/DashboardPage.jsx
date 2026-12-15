import { useState, useEffect } from 'react';
import { trackAlbumPlay, trackTrackPlay, fetchTracks, fetchFavorites, setAlbumFavorite, setTrackFavorite } from '../modules/library/api';
import { fetchPlayHistory } from '../modules/users/api';
import { fetchPlaylist, trackPlaylistPlay } from '../api/playlists';
import MediaTile from '../modules/library/MediaTile';
import { usePlayer } from '../modules/player/PlayerContext';

export default function DashboardPage({ onNavigate, playlists = [], refreshPlaylists, user }) {
  const [recentItems, setRecentItems] = useState([]);
  const [favorites, setFavorites] = useState({ albums: [], tracks: [] });
  const player = usePlayer();

  // ── Fetch top 6 recently played (per-user) ─────────────
  useEffect(() => {
    if (!user?.id) return;
    async function loadRecent() {
      try {
        const data = await fetchPlayHistory(user.id);
        const items = (data.items || [])
          .filter(i => {
            if (i.item_type === 'album') return i.album_title;
            if (i.item_type === 'playlist') return i.playlist_name;
            if (i.item_type === 'track') return i.track_title;
            return false;
          })
          .map(i => {
            if (i.item_type === 'track') {
              return {
                type: 'track',
                id: i.item_id,
                name: i.track_title,
                artist_name: i.track_artist_name || i.artist_name,
                artist_id: i.track_album_id ? null : i.artist_id,
                track_album_id: i.track_album_id,
                has_cover_art: i.track_album_has_cover || i.has_cover_art,
                played_at: i.played_at,
              };
            }
            return {
              type: i.item_type,
              id: i.item_id,
              name: i.item_type === 'album' ? i.album_title : i.playlist_name,
              artist_name: i.artist_name,
              artist_id: i.artist_id,
              has_cover_art: i.has_cover_art,
              played_at: i.played_at,
            };
          })
          .slice(0, 6);
        setRecentItems(items);
      } catch {
        setRecentItems([]);
      }
    }
    loadRecent();
  }, [user?.id]);

  // ── Fetch favorites (global, no user scoping) ──────────
  useEffect(() => {
    fetchFavorites()
      .then(data => setFavorites({ albums: data.albums || [], tracks: data.tracks || [] }))
      .catch(() => setFavorites({ albums: [], tracks: [] }));
  }, []);

  // ── Merge favorites into a single tile list, recent first ──
  const favoriteItems = [
    ...favorites.albums.map(a => ({
      type: 'album',
      id: a.id,
      name: a.title,
      artist_name: a.artist_name,
      artist_id: a.artist_id,
      has_cover_art: a.has_cover_art,
      favorited_at: a.favorited_at,
    })),
    ...favorites.tracks.map(t => ({
      type: 'track',
      id: t.id,
      name: t.title,
      artist_name: t.artist_name,
      artist_id: t.artist_id,
      track_album_id: t.album_id,
      has_cover_art: t.album_has_cover,
      favorited_at: t.favorited_at,
    })),
  ].sort((a, b) => new Date(b.favorited_at) - new Date(a.favorited_at));

  // ── Handlers ─────────────────────────────────────────
  const handleCardClick = (item) => {
    if (item.type === 'playlist') {
      onNavigate('playlist', { playlistId: item.id });
    } else if (item.type === 'album') {
      onNavigate('album', { albumId: item.id });
    } else if (item.type === 'track') {
      onNavigate('track', { trackId: item.id });
    }
  };

  const handlePlayRecent = async (item, e) => {
    e.stopPropagation();
    try {
      const data = await fetchTracks({ album_id: item.id, limit: 999 });
      const list = ((data.tracks || data || [])
        .filter(t => t.relative_path)
        .sort((a, b) => (a.disc_number || 1) - (b.disc_number || 1) || (a.track_number || 0) - (b.track_number || 0) || (a.title || '').localeCompare(b.title || '')));
      if (list.length > 0) {
        player.play(list);
        trackAlbumPlay(item.id).catch(() => {});
      }
    } catch (err) {
      console.error('Failed to play:', err);
    }
  };

  const handlePlayTrack = (item, e) => {
    e.stopPropagation();
    player.play({
      id: item.id,
      title: item.name,
      artist_name: item.artist_name,
      artist_id: item.artist_id,
      album_id: item.track_album_id,
    });
    trackTrackPlay(item.id).catch(() => {});
  };

  const handlePlayPlaylist = async (item, e) => {
    e.stopPropagation();
    try {
      const data = await fetchPlaylist(item.id);
      const list = ((data.tracks || data || [])
        .filter(t => t.relative_path));
      if (list.length > 0) {
        player.play(list);
        trackPlaylistPlay(item.id).then(() => refreshPlaylists?.()).catch(() => {});
      }
    } catch (err) {
      console.error('Failed to play playlist:', err);
    }
  };

  // ── Unfavorite: drop instantly from the Favorites view ──
  const handleUnfavorite = async (item, e) => {
    e.stopPropagation();
    const apiCall = item.type === 'album' ? setAlbumFavorite : setTrackFavorite;
    try {
      await apiCall(item.id, false);
      setFavorites(prev => ({
        albums: item.type === 'album' ? prev.albums.filter(a => a.id !== item.id) : prev.albums,
        tracks: item.type === 'track' ? prev.tracks.filter(t => t.id !== item.id) : prev.tracks,
      }));
    } catch (err) {
      console.error('Failed to unfavorite:', err);
    }
  };

  // ── Route play to the right handler by tile type ──
  const handlePlayItem = (item, e) => {
    if (item.type === 'album') return handlePlayRecent(item, e);
    if (item.type === 'track') return handlePlayTrack(item, e);
    return handlePlayPlaylist(item, e);
  };

  return (
    <div className="sm-page">
      {/* ── Recently Played ── */}
      <h2 className="sm-heading mb-3">Recently Played</h2>
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3 mb-8">
        {recentItems.map(item => (
          <MediaTile
            key={`${item.type}-${item.id}`}
            item={item}
            onNavigate={handleCardClick}
            onPlay={handlePlayItem}
            largeLabel={item.type === 'playlist'}
          />
        ))}
        {recentItems.length === 0 && (
          <>
            <div className="sm-skeleton" />
            <div className="sm-skeleton" />
            <div className="sm-skeleton" />
          </>
        )}
      </div>

      {/* ── Favorites ── */}
      <h2 className="sm-heading mb-3">Favorites</h2>
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3 mb-8">
        {favoriteItems.map(item => (
          <MediaTile
            key={`${item.type}-${item.id}`}
            item={item}
            onNavigate={handleCardClick}
            onPlay={handlePlayItem}
            onUnstar={handleUnfavorite}
          />
        ))}
        {favoriteItems.length === 0 && (
          <p className="col-span-full text-sm text-accent1/60">
            No favorites yet — star albums and tracks to see them here.
          </p>
        )}
      </div>

      {/* ── Playlists ── */}
      <h2 className="sm-heading mb-3">Playlists</h2>
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3 mb-8">
        {playlists.map(pl => (
          <MediaTile
            key={`playlist-${pl.id}`}
            item={{ type: 'playlist', id: pl.id, name: pl.name }}
            onNavigate={handleCardClick}
            onPlay={handlePlayItem}
            largeLabel
          />
        ))}
        {playlists.length === 0 && (
          <p className="col-span-full text-sm text-accent1/60">
            No playlists yet — create one in the Playlists tab.
          </p>
        )}
      </div>
    </div>
  );
}

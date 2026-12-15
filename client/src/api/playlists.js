import api from '../api/client';

export async function fetchPlaylists() {
  const { data } = await api.get('/playlists');
  return data;
}

export async function createPlaylist(name) {
  const { data } = await api.post('/playlists', { name });
  return data;
}

export async function deletePlaylist(id) {
  const { data } = await api.delete(`/playlists/${id}`);
  return data;
}

export async function fetchPlaylist(id, params = {}) {
  const { data } = await api.get(`/playlists/${id}`, { params });
  return data;
}

export async function addTrackToPlaylist(playlistId, trackId) {
  const { data } = await api.post(`/playlists/${playlistId}/tracks`, { track_id: trackId });
  return data;
}

export async function removeTrackFromPlaylist(playlistId, trackId) {
  const { data } = await api.delete(`/playlists/${playlistId}/tracks/${trackId}`);
  return data;
}

export async function trackPlaylistPlay(playlistId) {
  const { data } = await api.post(`/playlists/${playlistId}/play`);
  return data;
}

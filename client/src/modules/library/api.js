import api from '../../api/client';

// ── Albums ──────────────────────────────────────────────────────
export async function fetchAlbums(params = {}) {
  const { data } = await api.get('/albums', { params });
  return data;
}

export async function fetchAlbum(id) {
  const { data } = await api.get(`/albums/${id}`);
  return data;
}

export async function deleteAlbum(id) {
  const { data } = await api.delete(`/albums/${id}`);
  return data;
}

// ── Artists ─────────────────────────────────────────────────────
export async function fetchArtists(params = {}) {
  const { data } = await api.get('/artists', { params });
  return data;
}


export async function fetchArtist(id) {
  const { data } = await api.get(`/artists/${id}`);
  return data;
}

export async function deleteArtist(id) {
  const { data } = await api.delete(`/artists/${id}`);
  return data;
}

export async function addArtistAlias(artistId, alias) {
  const { data } = await api.post(`/artists/${artistId}/alias`, { alias });
  return data;
}

export async function deleteArtistAlias(artistId, alias) {
  const { data } = await api.delete(`/artists/${artistId}/alias`, { params: { alias } });
  return data;
}

// ── Tracks ──────────────────────────────────────────────────────
export async function fetchTracks(params = {}) {
  const { data } = await api.get('/tracks', { params });
  return data;
}

/** Every playable track, in the order the All Artists list is sorted. */
export async function fetchArtistQueue(params = {}) {
  const { data } = await api.get('/artists/queue', { params });
  return data;
}

export async function fetchTrack(id) {
  const { data } = await api.get(`/tracks/${id}`);
  return data;
}

export async function deleteTrackFile(trackId) {
  const { data } = await api.delete(`/tracks/${trackId}`);
  return data;
}

export async function searchMusic(q, params = {}) {
  const { data } = await api.get('/search', { params: { q, ...params } });
  return data;
}

export async function trackAlbumPlay(albumId) {
  const { data } = await api.post(`/albums/${albumId}/play`);
  return data;
}

export async function trackTrackPlay(trackId) {
  const { data } = await api.post(`/tracks/${trackId}/play`);
  return data;
}

// ── Favorites ───────────────────────────────────────────────────
export async function setAlbumFavorite(albumId, favorite) {
  const { data } = await api.put(`/albums/${albumId}/favorite`, { favorite });
  return data;
}

export async function setTrackFavorite(trackId, favorite) {
  const { data } = await api.put(`/tracks/${trackId}/favorite`, { favorite });
  return data;
}

export async function fetchFavorites() {
  const { data } = await api.get('/favorites');
  return data;
}

// ── Library scans ────────────────────────────────────────────────
// Three independent scans: 'music' | 'audiobooks' | 'podcasts'.

/** Start a library scan. Resolves even when one is already running. */
export async function startScan(library) {
  try {
    const { data } = await api.post(`/library/scan/start/${library}`);
    return data; // { status, job }
  } catch (err) {
    if (err.response?.status === 409) return { already: true, job: err.response.data.job };
    throw err;
  }
}

/** Poll all three scans: { music, audiobooks, podcasts }. */
export async function getScanStatuses() {
  const { data } = await api.get('/library/scan/status');
  return data;
}

export async function cancelScan(library) {
  const { data } = await api.post(`/library/scan/cancel/${library}`);
  return data;
}

// ── External reference links ─────────────────────────────────────
// One link per (entity, source). entityType is 'artist' | 'album' | 'author'
// | 'book' | 'podcast'; the endpoint path differs per entity.

const LINK_PATHS = {
  artist: (id) => `/artists/${id}/external-id`,
  album: (id) => `/albums/${id}/external-id`,
  author: (id) => `/audiobooks/authors/${id}/external-id`,
  book: (id) => `/audiobooks/books/${id}/external-id`,
  podcast: (id) => `/podcasts/${id}/external-id`,
};

/** Add or replace an entity's external link. */
export async function addEntityLink(entityType, id, url) {
  const { data } = await api.post(LINK_PATHS[entityType](id), { url });
  return data;
}

/** Remove an entity's external link for one source. */
export async function deleteEntityLink(entityType, id, source) {
  const { data } = await api.delete(LINK_PATHS[entityType](id), { params: { source } });
  return data;
}
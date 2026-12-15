import api from '../api/client';

/**
 * Fetch podcasts with optional query params.
 * @param {Object} [params] - { limit, offset }
 */
export async function fetchPodcasts(params = {}) {
  const { data } = await api.get('/podcasts', { params });
  return data;
}


export async function deletePodcast(id) {
  const { data } = await api.delete(`/podcasts/${id}`);
  return data;
}

/** Delete a single episode (removes its audio file from the server). */
export async function deletePodcastEpisode(episodeId) {
  const { data } = await api.delete(`/podcasts/episodes/${episodeId}`);
  return data;
}

/**
 * Fetch a single podcast by ID, including its episodes (newest first)
 * and the requesting user's saved listening progress per episode.
 * @param {number|string} id
 */
export async function fetchPodcast(id) {
  const { data } = await api.get(`/podcasts/${id}`);
  return data;
}

/** Save the requesting user's listening position for an episode. */
export async function savePodcastProgress(episodeId, positionSeconds, durationSeconds) {
  const { data } = await api.put(`/podcasts/episodes/${episodeId}/progress`, {
    position_seconds: positionSeconds,
    duration_seconds: durationSeconds,
  });
  return data;
}

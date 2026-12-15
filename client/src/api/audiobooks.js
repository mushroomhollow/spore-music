import api from '../api/client';

/**
 * Fetch authors with optional pagination.
 * @param {Object} [params] - { limit, offset }
 */
export async function fetchAuthors(params = {}) {
  const { data } = await api.get('/audiobooks', { params });
  return data;
}


export async function deleteAuthor(id) {
  const { data } = await api.delete(`/audiobooks/authors/${id}`);
  return data;
}

/**
 * Fetch a single author with ALL its books (flat list — series is
 * tracked in the DB only, never surfaced in the UI).
 * @param {string} id
 */
export async function fetchAuthor(id) {
  const { data } = await api.get(`/audiobooks/authors/${id}`);
  return data;
}

export async function deleteBook(id) {
  const { data } = await api.delete(`/audiobooks/books/${id}`);
  return data;
}

/** Fetch a single book with its files and the user's saved progress. */
export async function fetchBook(id) {
  const { data } = await api.get(`/audiobooks/books/${id}`);
  return data;
}

/** Save the requesting user's listening position for a book file. */
export async function saveFileProgress(fileId, positionSeconds, durationSeconds) {
  const { data } = await api.put(`/audiobooks/files/${fileId}/progress`, {
    position_seconds: positionSeconds,
    duration_seconds: durationSeconds,
  });
  return data;
}

/** Delete a single book file (removes its audio file from the server). */
export async function deleteBookFile(bookId, fileId) {
  const { data } = await api.delete(`/audiobooks/books/${bookId}/files/${fileId}`);
  return data;
}

/** Books the user has started but not finished, most recent first. */
export async function fetchRecentlyPlayed() {
  const { data } = await api.get('/audiobooks/recently-played');
  return data;
}

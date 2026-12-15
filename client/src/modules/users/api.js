import api from '../../api/client';

export async function fetchUsers() {
  const { data } = await api.get('/users');
  return data;
}

export async function fetchUserWhitelist(userId) {
  const { data } = await api.get(`/users/${userId}/whitelist`);
  return data;
}

export async function deleteWhitelistEntry(ip) {
  const { data } = await api.delete('/users/whitelist', { data: { ip } });
  return data;
}

export async function deleteSession(sessionId) {
  const { data } = await api.delete(`/users/sessions/${sessionId}`);
  return data;
}

export async function updateUserMusicPath(userId, path) {
  const { data } = await api.put(`/users/${userId}/music-path`, { music_path: path });
  return data;
}

export async function updateUserRole(userId, role) {
  const { data } = await api.put(`/users/${userId}/role`, { role });
  return data;
}

export async function createUser(username, displayName, password, role) {
  const { data } = await api.post('/users', { username, display_name: displayName, password, role });
  return data;
}

export async function deleteUser(userId) {
  const { data } = await api.delete(`/users/${userId}`);
  return data;
}

export async function fetchPlayHistory(userId) {
  const { data } = await api.get(`/users/${userId}/play-history`);
  return data;
}

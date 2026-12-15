import api from './client';

export async function fetchThemes() {
  const { data } = await api.get('/themes');
  return data.themes;
}

export async function fetchTheme(id) {
  const { data } = await api.get(`/themes/${id}`);
  return data.theme;
}

export async function createTheme(name, colors, dark_mode = false) {
  const { data } = await api.post('/themes', { name, colors, dark_mode });
  return data.theme;
}

export async function updateTheme(id, name, colors, dark_mode) {
  const body = {};
  if (name !== undefined) body.name = name;
  if (colors !== undefined) body.colors = colors;
  if (dark_mode !== undefined) body.dark_mode = dark_mode;
  const { data } = await api.put(`/themes/${id}`, body);
  return data.theme;
}

export async function deleteTheme(id) {
  const { data } = await api.delete(`/themes/${id}`);
  return data;
}

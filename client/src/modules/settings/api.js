import api from '../../api/client';

export async function fetchPreferences() {
  const { data } = await api.get('/auth/preferences');
  return data.preferences;
}

export async function updatePreferences(prefs) {
  const { data } = await api.put('/auth/preferences', prefs);
  return data.preferences;
}

// ── Global admin settings (Settings → Library) ────────────────
export async function fetchGlobalSettings() {
  const { data } = await api.get('/auth/admin-settings');
  return data.settings;
}

export async function updateGlobalSettings(settings) {
  const { data } = await api.put('/auth/admin-settings', settings);
  return data.settings;
}

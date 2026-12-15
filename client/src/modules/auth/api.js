import api from '../../api/client';

// ─── Auth check ──────────────────────────────────────────
// Returns { status: 'auto_login'|'login_required'|'code_required'|'blacklisted', user?, ... }
export async function checkAuth() {
  const { data } = await api.post('/auth/check');
  return data;
}

// ─── First-run setup ─────────────────────────────────────
// A fresh install has no account: the first admin is created with the one-time
// token printed in the server log (see docs/INSTALL.md §7).
export async function getSetupStatus() {
  const { data } = await api.get('/setup/status');
  return data;
}

export async function completeSetup({ token, username, password, displayName }) {
  const { data } = await api.post('/setup', {
    token,
    username,
    password,
    display_name: displayName,
  });
  return data;
}

// ─── Login with username + password ──────────────────────
export async function login(username, password) {
  const { data } = await api.post('/auth/login', { username, password });
  return data;
}

// ─── Validate an access code ─────────────────────────────
// Returns { success, reg_token } or errors with remaining attempts
export async function checkCode(code) {
  const { data } = await api.post('/auth/check-code', { code });
  return data;
}

// ─── Register after access code ──────────────────────────
export async function registerFromCode(regToken, username, password, displayName) {
  const { data } = await api.post('/auth/register-from-code', {
    reg_token: regToken,
    username,
    password,
    display_name: displayName,
  });
  return data;
}

// ─── Logout ──────────────────────────────────────────────
export async function logout() {
  const { data } = await api.post('/auth/logout');
  return data;
}

// ─── Check current session ───────────────────────────────
export async function checkSession() {
  const { data } = await api.post('/auth/me');
  return data;
}

// ─── Set password from code (existing user) ──────────────
export async function setPasswordFromCode(regToken, password) {
  const { data } = await api.post('/auth/set-password-from-code', { reg_token: regToken, password });
  return data;
}

// ─── Change password ─────────────────────────────────────
export async function changePassword(currentPassword, newPassword) {
  const { data } = await api.post('/auth/change-password', { currentPassword, newPassword });
  return data;
}

// ─── Device token storage ─────────────────────────────────
// The long-lived auto-login credential issued at login/register.
// Stored alongside the session cookie; sent as X-Device-Token on
// every request so /auth/check can silently re-authenticate.
// Implemented in deviceToken.js (shared with the axios client).
export { getDeviceToken, setDeviceToken, clearDeviceToken } from './deviceToken';

// ─── Session management (current user) ────────────────────
export async function revokeDevice(deviceId) {
  const { data } = await api.post('/auth/revoke-device', { device_id: deviceId });
  return data;
}

export async function logoutAll() {
  const { data } = await api.post('/auth/logout-all');
  return data;
}

// ─── Admin security endpoints (Settings → Security) ───────
export async function getAdminSessions() {
  const { data } = await api.get('/auth/admin/sessions');
  return data;
}

export async function revokeAdminSession(sessionId) {
  const { data } = await api.post(`/auth/admin/sessions/${sessionId}/revoke`);
  return data;
}

export async function getAdminDevices() {
  const { data } = await api.get('/auth/admin/devices');
  return data;
}

export async function revokeAdminDevice(deviceId) {
  const { data } = await api.post(`/auth/admin/devices/${deviceId}/revoke`);
  return data;
}

export async function getAdminAudit(limit = 100) {
  const { data } = await api.get('/auth/admin/audit', { params: { limit } });
  return data;
}

export async function getAdminIps() {
  const { data } = await api.get('/auth/admin/ips');
  return data;
}

export async function unblockIp(ip) {
  const { data } = await api.post(`/auth/admin/ips/${encodeURIComponent(ip)}/unblock`);
  return data;
}

export async function blockIp(ip) {
  const { data } = await api.post(`/auth/admin/ips/${encodeURIComponent(ip)}/block`);
  return data;
}

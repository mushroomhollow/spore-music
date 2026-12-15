// Device token storage — the long-lived auto-login credential issued at
// login/register. Lives in its own module so both the axios client and the
// auth API can use it without a circular import.
const DEVICE_TOKEN_KEY = 'spore_device_token';

export function getDeviceToken() {
  try {
    return localStorage.getItem(DEVICE_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setDeviceToken(token) {
  try {
    if (token) localStorage.setItem(DEVICE_TOKEN_KEY, token);
    else localStorage.removeItem(DEVICE_TOKEN_KEY);
  } catch { /* ignore */ }
}

export function clearDeviceToken() {
  setDeviceToken(null);
}

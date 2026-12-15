import { useState, useEffect, useCallback } from 'react';
import { checkAuth, login as apiLogin, logout as apiLogout, registerFromCode, setPasswordFromCode } from './api';

export default function useAuth() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // ─── Check auth on mount ─────────────────────────────
  useEffect(() => {
    checkAuth()
      .then(data => {
        if (data.status === 'auto_login' && data.user) {
          setUser(data.user);
        }
      })
      .catch(() => {
        // Not authenticated
      })
      .finally(() => setLoading(false));
  }, []);

  // ─── Login ────────────────────────────────────────────
  const login = useCallback(async (username, password) => {
    setError(null);
    try {
      const result = await apiLogin(username, password);
      setUser(result.user);
      return result;
    } catch (err) {
      const msg = err.response?.data?.error || 'Login failed';
      setError(msg);
      throw err;
    }
  }, []);

  // ─── Logout ───────────────────────────────────────────
  const logout = useCallback(async () => {
    try {
      await apiLogout();
    } catch {
      // Even if the API call fails, clear client state
    }
    setUser(null);
  }, []);

  // ─── Register from code ───────────────────────────────
  const register = useCallback(async (regToken, username, password, displayName) => {
    setError(null);
    try {
      const result = await registerFromCode(regToken, username, password, displayName);
      setUser(result.user);
      return result;
    } catch (err) {
      const msg = err.response?.data?.error || 'Registration failed';
      setError(msg);
      throw err;
    }
  }, []);

  // ─── Set password from code (existing user) ──────────
  const setPassword = useCallback(async (regToken, password) => {
    setError(null);
    try {
      await setPasswordFromCode(regToken, password);
    } catch (err) {
      const msg = err.response?.data?.error || 'Failed to set password';
      setError(msg);
      throw err;
    }
  }, []);

  return {
    user,
    loading,
    error,
    setError,
    isAdmin: user?.role === 'admin',
    login,
    logout,
    register,
    setPassword,
    setUser,
  };
}

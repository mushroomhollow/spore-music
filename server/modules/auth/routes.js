// ─── Auth Routes ──────────────────────────────────────────────────
// Authentication endpoints: check, login, access-code flows,
// registration, logout, session info, password management.

const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const pool = require('../../db/pool');
const config = require('../../config');
const {
  findSession,
  findOrCreateIp,
  findOrCreateDevice,
  bindDeviceToUser,
  createSession,
  deleteSession,
  findUserByUsername,
  createUser,
  updateLastLogin,
  resolveIp,
  resolveDeviceId,
  resolveDeviceToken,
  createDeviceToken,
  findDeviceToken,
  revokeDeviceTokens,
  revokeAllForUser,
  revokeDeviceById,
  audit,
} = require('./service');

const { requireSession, requireAdmin, blacklistCheck } = require('./middleware');

const { getServerVersion } = require('../about/routes');

// ─── Rate Limiters (per IP) ──────────────────────────────────────
// Uses resolveIp() for consistency with existing auth IP tracking,
// including support for cf-connecting-ip header from Cloudflare.

// Tracks IPs that have already been rate-limited once in the current
// window. On the second rate-limit hit, the IP gets blacklisted in
// the database for permanent blocking.
const loginRateLimitWarned = new Set();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,       // 15 minute window
  max: 5,                           // 5 attempts per window
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => resolveIp(req),
  handler: async (req, res) => {
    const ip = resolveIp(req);

    if (loginRateLimitWarned.has(ip)) {
      // Second+ rate-limit hit — this IP is actively brute-forcing
      try {
        await pool.query(
          `INSERT INTO ip_addresses (ip, whitelisted, blacklisted, notes)
           VALUES ($1, false, true, 'Brute force login — repeated rate limit violations')
           ON CONFLICT (ip) DO UPDATE
           SET whitelisted = false, blacklisted = true, notes = 'Brute force login — repeated rate limit violations', update_date = NOW()`,
          [ip]
        );
        console.log(`[Auth] Blacklisted ${ip} — repeated login brute force`);
      } catch (err) {
        console.error('[Auth] Blacklist error:', err.message);
      }
      loginRateLimitWarned.delete(ip);
    } else {
      loginRateLimitWarned.add(ip);
    }

    res.status(429).json({ error: 'Too many login attempts. Try again in 15 minutes.' });
  },
});

const codeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => resolveIp(req),
  message: { error: 'Too many attempts. Try again in 15 minutes.' },
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,        // 1 hour window
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => resolveIp(req),
  message: { error: 'Too many registration attempts. Try again later.' },
});

// Track failed code attempts in memory (per IP)
const failedCodeAttempts = new Map();

// ─── Helper: set session cookie ──────────────────────────────────
// sameSite: 'lax' in ALL environments. The Capacitor-era 'none' is gone —
// web + API are same-origin everywhere (nginx serves both, Vite proxies in
// dev), and the native Android app sends the cookie as an explicit header,
// which sameSite does not affect. 'lax' blocks cross-site state-changing
// requests at the cookie layer (the CSRF defense).
function setSessionCookie(req, res, session, expiresAt) {
  res.cookie('device_token', session.token, {
    httpOnly: true,
    secure: isSecureRequest(req),
    sameSite: 'lax',
    path: '/',
    maxAge: expiresAt.getTime() - Date.now(),
  });
}

// Whether the request actually arrived over HTTPS. Not NODE_ENV: a browser
// discards a `Secure` cookie it is handed over plain HTTP, so a production
// build opened at http://<host>:8080 — the documented first-run path in
// docs/DOCKER.md — would authenticate, set a cookie the browser throws away,
// and then 401 every data route, leaving a console whose navigation works and
// whose every list is empty. The API has no published port (docker/compose.yaml
// publishes only the web container, which is the sole route in), so the
// forwarded scheme is the real one; anything else in front of the API is
// expected to set it too. See docs/DOCKER.md §9.
function isSecureRequest(req) {
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  if (forwarded) return forwarded === 'https';
  return req.secure;
}

// ─── POST /api/auth/check ────────────────────────────────────────
// Determine the current auth status for this IP + device.
// No auth required — first call every visitor makes.
//
// Ladder:
//   1. valid session cookie + active user            → auto_login
//   2. valid device token (hashed, unrevoked)        → auto_login (rotate token)
//   3. IP known OR device known                      → login_required
//   4. neither known                                 → code_required
router.post('/check', blacklistCheck, async (req, res) => {
  try {
    const ip = resolveIp(req);
    const deviceId = resolveDeviceId(req);
    const deviceToken = req.cookies.device_token;
    const serverVersion = (await getServerVersion()).version;

    // Tier 1: valid session cookie
    let session = null;
    if (deviceToken) {
      session = await findSession(deviceToken);
    }
    if (session && session.user_id) {
      const userResult = await pool.query(
        'SELECT id, username, display_name, role FROM users WHERE id = $1 AND is_active = true',
        [session.user_id]
      );
      if (userResult.rows.length > 0) {
        // Refresh the device binding so the admin Devices list stays current
        if (deviceId) await bindDeviceToUser(deviceId, session.user_id, ip);
        return res.json({ status: 'auto_login', user: userResult.rows[0], server_version: serverVersion });
      }
    }

    // Tier 2: valid device token (the auto-login key)
    const rawDeviceToken = resolveDeviceToken(req);
    const devTokenRec = rawDeviceToken ? await findDeviceToken(rawDeviceToken) : null;
    if (devTokenRec) {
      // Rotate: revoke the presented token, issue a fresh one
      const ipRec = await findOrCreateIp(ip);
      const newToken = await createDeviceToken(devTokenRec.user_id, devTokenRec.device_identifier, ip);
      const newSession = await createSession(ipRec.id, devTokenRec.device_id, devTokenRec.user_id, 72);
      const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
      setSessionCookie(req, res, newSession, expiresAt);
      if (deviceId) await bindDeviceToUser(deviceId, devTokenRec.user_id, ip);
      await audit('auto_login', {
        user_id: devTokenRec.user_id,
        ip,
        device_id: deviceId,
        detail: 'device_token',
      });
      return res.json({
        status: 'auto_login',
        user: {
          id: devTokenRec.user_id,
          username: devTokenRec.username,
          display_name: devTokenRec.display_name,
          role: devTokenRec.role,
        },
        device_token: newToken,
        server_version: serverVersion,
      });
    }

    // Tier 3: this device has been authorised before → password form.
    //
    // The IP address is deliberately not part of this decision. It is recorded
    // for the admin view and can be blacklisted, but it is not a credential:
    // everything behind one NAT inherits it, a roaming phone loses it, and a
    // spoofed forwarding header forges it.
    await findOrCreateIp(ip);
    const devRec = deviceId ? await findOrCreateDevice(deviceId) : null;
    const deviceKnown = !!devRec && !!devRec.user_id;

    if (deviceKnown) {
      return res.json({
        status: 'login_required',
        deviceTrusted: deviceKnown,
        deviceKnown,
        server_version: serverVersion,
      });
    }

    // Tier 4: nothing known — access code wall
    res.json({ status: 'code_required', server_version: serverVersion });
  } catch (error) {
    console.error('[Auth Check] Error:', error);
    res.status(500).json({ error: 'Auth check failed' });
  }
});

// ─── POST /api/auth/login ────────────────────────────────────────
// Standard login with username + password.
router.post('/login', blacklistCheck, loginLimiter, async (req, res) => {
  try {
    const { username, password } = req.body;
    const ip = resolveIp(req);
    const deviceId = resolveDeviceId(req);
    const serverVersion = (await getServerVersion()).version;

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password required' });
    }

    const user = await findUserByUsername(username);
    if (!user) {
      console.log(`[Auth] Login failed: unknown user ${username}`);
      await audit('login_fail', { ip, device_id: deviceId, detail: `unknown user ${username}` });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (!user.is_active) {
      await audit('login_fail', { user_id: user.id, ip, device_id: deviceId, detail: 'account disabled' });
      return res.status(403).json({ error: 'Account disabled' });
    }

    const isValid = await bcrypt.compare(password, user.password_hash);
    if (!isValid) {
      console.log(`[Auth] Login failed: bad password for ${username}`);
      await audit('login_fail', { user_id: user.id, ip, device_id: deviceId, detail: 'bad password' });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Update last login
    await updateLastLogin(user.id);

    // Create session
    const ipRec = await findOrCreateIp(ip);
    const devRec = deviceId ? await findOrCreateDevice(deviceId) : null;
    const newSession = await createSession(ipRec.id, devRec?.id, user.id, 72);
    const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
    setSessionCookie(req, res, newSession, expiresAt);

    // Authorise *this device* — a server-issued token — not this network
    // address. Nothing here marks the IP as trusted: that is what made the
    // access-code wall cosmetic for anyone on a known network.
    if (deviceId) await bindDeviceToUser(deviceId, user.id, ip);

    // Issue (or rotate) the long-lived device token — the auto-login key
    const deviceToken = await createDeviceToken(user.id, deviceId, ip);

    await audit('login_success', { user_id: user.id, ip, device_id: deviceId });

    console.log(`[Auth] Login: ${username} from ${ip} (device: ${deviceId || 'unset'})`);
    res.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        display_name: user.display_name,
        role: user.role,
      },
      device_token: deviceToken,
      server_version: serverVersion,
    });
  } catch (error) {
    console.error('[Auth] Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// ─── POST /api/auth/check-code ───────────────────────────────────
// Validate a temporary access code. 3 failures → blacklist IP.
router.post('/check-code', blacklistCheck, codeLimiter, async (req, res) => {
  try {
    const { code } = req.body;
    const ip = resolveIp(req);

    if (!code) {
      return res.status(400).json({ error: 'Access code required' });
    }

    // Double-check blacklist
    const ipRec = await findOrCreateIp(ip);
    if (ipRec.blacklisted) {
      return res.status(403).send('Access Denied');
    }

    // Find matching code (compare bcrypt hashes)
    const result = await pool.query(
      `SELECT id, code_hash, max_uses, used_count, expires_at, is_active, target_user_id
       FROM access_codes WHERE is_active = true`
    );

    let matchedCode = null;
    for (const row of result.rows) {
      if (await bcrypt.compare(code.toUpperCase(), row.code_hash)) {
        matchedCode = row;
        break;
      }
    }

    if (!matchedCode) {
      // Failed attempt tracking
      const attempts = (failedCodeAttempts.get(ip) || 0) + 1;
      failedCodeAttempts.set(ip, attempts);
      console.log(`[Auth Code] Failed attempt ${attempts}/3 from ${ip}`);
      await audit('code_fail', { ip, device_id: resolveDeviceId(req), detail: `attempt ${attempts}/3` });

      if (attempts >= 3) {
        await pool.query(
          `UPDATE ip_addresses SET whitelisted = false, blacklisted = true, notes = $1, update_date = NOW()
           WHERE ip = $2`,
          ['3 failed access code attempts', ip]
        );
        failedCodeAttempts.delete(ip);
        console.log(`[Auth Code] Blacklisted ${ip} — 3 failed attempts`);
        await audit('blacklist', { ip, device_id: resolveDeviceId(req), detail: '3 failed access code attempts' });
        return res.status(403).send('Access Denied');
      }

      const remaining = 3 - attempts;
      return res.status(401).json({
        error: `Invalid code. ${remaining} attempt${remaining !== 1 ? 's' : ''} remaining.`,
        remaining,
      });
    }

    // Check expiry
    if (Date.now() > new Date(matchedCode.expires_at).getTime()) {
      await pool.query('UPDATE access_codes SET is_active = false WHERE id = $1', [matchedCode.id]);
      return res.status(401).json({ error: 'Code has expired' });
    }

    // Check max uses
    if (matchedCode.max_uses && matchedCode.used_count >= matchedCode.max_uses) {
      await pool.query('UPDATE access_codes SET is_active = false WHERE id = $1', [matchedCode.id]);
      return res.status(401).json({ error: 'Code has been used too many times' });
    }

    // Success — increment use count, issue reg token
    await pool.query('UPDATE access_codes SET used_count = used_count + 1 WHERE id = $1', [matchedCode.id]);
    failedCodeAttempts.delete(ip);

    const regToken = crypto.randomBytes(32).toString('hex');
    if (!global.regTokens) global.regTokens = new Map();

    if (matchedCode.target_user_id) {
      // Existing-user code: return set-password flow
      const userResult = await pool.query(
        'SELECT id, username, display_name FROM users WHERE id = $1',
        [matchedCode.target_user_id]
      );
      if (userResult.rows.length === 0) {
        return res.status(400).json({ error: 'Target user no longer exists' });
      }
      const targetUser = userResult.rows[0];
      global.regTokens.set(regToken, {
        ip,
        expires: Date.now() + 15 * 60 * 1000,
        type: 'set_password',
        target_user_id: targetUser.id,
      });
      console.log(`[Auth Code] Existing-user code redeemed from ${ip}, target: ${targetUser.username}`);
      await audit('code_success', { user_id: targetUser.id, ip, device_id: resolveDeviceId(req), detail: 'existing-user code (set password)' });
      return res.json({
        success: true,
        reg_token: regToken,
        type: 'set_password',
        target_username: targetUser.username,
        target_user_id: targetUser.id,
      });
    }

    // New-user code
    global.regTokens.set(regToken, {
      ip,
      expires: Date.now() + 15 * 60 * 1000,
      type: 'register',
    });
    console.log(`[Auth Code] Code redeemed from ${ip}`);
    await audit('code_success', { ip, device_id: resolveDeviceId(req), detail: 'new-user code' });
    res.json({
      success: true,
      reg_token: regToken,
    });
  } catch (error) {
    console.error('[Auth Code] Error:', error);
    res.status(500).json({ error: 'Code validation failed' });
  }
});

// ─── POST /api/auth/register-from-code ───────────────────────────
// Create a new user account after validating an access code.
router.post('/register-from-code', blacklistCheck, registerLimiter, async (req, res) => {
  try {
    const { reg_token, username, password, display_name } = req.body;
    const ip = resolveIp(req);
    const deviceId = resolveDeviceId(req);

    if (!reg_token || !username || !password) {
      return res.status(400).json({ error: 'Registration token, username, and password required' });
    }

    if (!global.regTokens || !global.regTokens.has(reg_token)) {
      return res.status(401).json({ error: 'Invalid or expired registration token' });
    }

    const regData = global.regTokens.get(reg_token);
    if (regData.ip !== ip || Date.now() > regData.expires) {
      global.regTokens.delete(reg_token);
      return res.status(401).json({ error: 'Registration token expired' });
    }

    global.regTokens.delete(reg_token);

    // Check username uniqueness
    const existing = await pool.query('SELECT id FROM users WHERE username = $1', [username]);
    if (existing.rows.length > 0) {
      return res.status(409).json({ error: 'Username already taken' });
    }

    // Create user
    const passwordHash = await bcrypt.hash(password, 10);
    const user = await createUser(username, display_name || username, passwordHash, 'member');

    // The access code authorised this *device*; bind it and let the device
    // token carry it from here. The IP is not marked as trusted — see the note
    // in the /check ladder.
    if (deviceId) await bindDeviceToUser(deviceId, user.id, ip);

    // Create session
    const ipRec = await findOrCreateIp(ip);
    const devRec = deviceId ? await findOrCreateDevice(deviceId) : null;
    const newSession = await createSession(ipRec.id, devRec?.id, user.id, 72);
    const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000);
    setSessionCookie(req, res, newSession, expiresAt);

    // Issue the long-lived device token (auto-login key)
    const deviceToken = await createDeviceToken(user.id, deviceId, ip);

    await audit('register', { user_id: user.id, ip, device_id: deviceId });

    console.log(`[Auth] New user registered: ${username} from ${ip}`);
    res.json({ success: true, user, device_token: deviceToken });
  } catch (error) {
    console.error('[Auth] Registration error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// ─── POST /api/auth/set-password-from-code ───────────────────────
// Existing user sets a new password after redeeming an access code.
router.post('/set-password-from-code', blacklistCheck, registerLimiter, async (req, res) => {
  try {
    const { reg_token, password } = req.body;
    const ip = resolveIp(req);

    if (!reg_token || !password) {
      return res.status(400).json({ error: 'Registration token and password required' });
    }

    if (!global.regTokens || !global.regTokens.has(reg_token)) {
      return res.status(401).json({ error: 'Invalid or expired registration token' });
    }

    const regData = global.regTokens.get(reg_token);
    if (regData.type !== 'set_password') {
      global.regTokens.delete(reg_token);
      return res.status(400).json({ error: 'Invalid token type' });
    }

    if (regData.ip !== ip || Date.now() > regData.expires) {
      global.regTokens.delete(reg_token);
      return res.status(401).json({ error: 'Registration token expired' });
    }

    global.regTokens.delete(reg_token);

    // Update password
    const passwordHash = await bcrypt.hash(password, 10);
    await pool.query(
      'UPDATE users SET password_hash = $1 WHERE id = $2',
      [passwordHash, regData.target_user_id]
    );

    await audit('password_change', { user_id: regData.target_user_id, ip, device_id: resolveDeviceId(req), detail: 'set via access code' });

    console.log(`[Auth] Password set via code for user: ${regData.target_user_id} from ${ip}`);
    res.json({ success: true });
  } catch (error) {
    console.error('[Auth] Set password error:', error);
    res.status(500).json({ error: 'Failed to set password' });
  }
});

// ─── POST /api/auth/logout ───────────────────────────────────────
router.post('/logout', async (req, res) => {
  try {
    const deviceToken = req.cookies.device_token;
    const session = deviceToken ? await findSession(deviceToken) : null;
    if (deviceToken) {
      await deleteSession(deviceToken);
    }
    // Revoke the long-lived device token too — full logout means the
    // device must log in again (no silent re-auth).
    const deviceId = resolveDeviceId(req);
    if (session?.user_id && deviceId) {
      await revokeDeviceTokens(deviceId, session.user_id);
    }
    if (session?.user_id) {
      await audit('logout', { user_id: session.user_id, ip: resolveIp(req), device_id: deviceId });
    }
    res.clearCookie('device_token', { path: '/' });
    res.json({ success: true });
  } catch (error) {
    console.error('[Auth] Logout error:', error);
    res.status(500).json({ error: 'Logout failed' });
  }
});

// ─── POST /api/auth/revoke-device ────────────────────────────────
// Revoke a specific device's tokens + sessions (current user's own device).
router.post('/revoke-device', requireSession, async (req, res) => {
  try {
    const { device_id } = req.body;
    if (!device_id) return res.status(400).json({ error: 'device_id required' });
    const ip = resolveIp(req);
    await revokeDeviceTokens(device_id, req.session.user_id);
    await pool.query(
      `DELETE FROM sessions WHERE device_id = (SELECT id FROM devices WHERE device_id = $1) AND user_id = $2`,
      [device_id, req.session.user_id]
    );
    await audit('revoke', { user_id: req.session.user_id, ip, device_id, detail: 'user revoked device' });
    res.json({ success: true });
  } catch (error) {
    console.error('[Auth] Revoke device error:', error);
    res.status(500).json({ error: 'Revoke failed' });
  }
});

// ─── POST /api/auth/logout-all ───────────────────────────────────
// Revoke every session + device token for the current user.
router.post('/logout-all', requireSession, async (req, res) => {
  try {
    await revokeAllForUser(req.session.user_id);
    await audit('revoke', { user_id: req.session.user_id, ip: resolveIp(req), device_id: resolveDeviceId(req), detail: 'logout all devices' });
    res.clearCookie('device_token', { path: '/' });
    res.json({ success: true });
  } catch (error) {
    console.error('[Auth] Logout-all error:', error);
    res.status(500).json({ error: 'Logout-all failed' });
  }
});

// ─── POST /api/auth/me ───────────────────────────────────────────
// Return current user info (requires valid session).
router.post('/me', requireSession, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, username, display_name, role, email, created_at, last_login FROM users WHERE id = $1',
      [req.session.user_id]
    );
    if (result.rows.length === 0) {
      return res.status(401).json({ authenticated: false });
    }
    res.json({ authenticated: true, user: result.rows[0] });
  } catch (error) {
    console.error('[Auth] Session error:', error);
    res.status(500).json({ error: 'Session check failed' });
  }
});

// ─── POST /api/auth/change-password ──────────────────────────────
// Change password for the currently authenticated user.
router.post('/change-password', requireSession, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current and new password required' });
    }

    const result = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.session.user_id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const isValid = await bcrypt.compare(currentPassword, result.rows[0].password_hash);
    if (!isValid) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [newHash, req.session.user_id]);

    await audit('password_change', { user_id: req.session.user_id, ip: resolveIp(req), device_id: resolveDeviceId(req), detail: 'changed via settings' });

    console.log(`[Auth] Password changed for user: ${req.session.username}`);
    res.json({ success: true });
  } catch (error) {
    console.error('[Auth] Password change error:', error);
    res.status(500).json({ error: 'Password change failed' });
  }
});

// ─── Admin Security Endpoints ────────────────────────────────────
// All requireAdmin. Power the Settings → Security panel.

// GET /api/auth/admin/sessions — active sessions
router.get('/admin/sessions', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT s.id, s.create_date, s.expire_date, s.user_id,
              u.username, u.display_name,
              d.device_id, d.last_ip AS device_last_ip,
              ip.ip AS session_ip
       FROM sessions s
       LEFT JOIN users u ON u.id = s.user_id
       LEFT JOIN devices d ON d.id = s.device_id
       LEFT JOIN ip_addresses ip ON ip.id = s.ip_address_id
       WHERE s.expire_date > NOW()
       ORDER BY s.create_date DESC
       LIMIT 200`
    );
    res.json({ sessions: result.rows });
  } catch (error) {
    console.error('[Auth Admin] sessions error:', error);
    res.status(500).json({ error: 'Failed to list sessions' });
  }
});

// POST /api/auth/admin/sessions/:id/revoke
router.post('/admin/sessions/:id/revoke', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM sessions WHERE id = $1 RETURNING id', [req.params.id]);
    if (result.rows.length === 0) return res.status(404).json({ error: 'Session not found' });
    await audit('revoke', { user_id: req.session.user_id, ip: resolveIp(req), detail: `admin revoked session ${req.params.id}` });
    res.json({ success: true });
  } catch (error) {
    console.error('[Auth Admin] session revoke error:', error);
    res.status(500).json({ error: 'Failed to revoke session' });
  }
});

// GET /api/auth/admin/devices — devices with last-seen + binding.
// Only devices that are CURRENTLY relevant are listed: those with an active
// (unrevoked) device token OR at least one active (unexpired) session.
// Stale device rows from long-expired sessions don't clutter the admin UI.
router.get('/admin/devices', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT d.id, d.device_id, d.user_id, d.last_seen_at, d.last_ip, d.create_date,
              u.username, u.display_name,
              (dt.id IS NOT NULL AND dt.revoked_at IS NULL) AS has_active_token
       FROM devices d
       LEFT JOIN users u ON u.id = d.user_id
       LEFT JOIN LATERAL (
         SELECT id, revoked_at FROM device_tokens WHERE device_id = d.id LIMIT 1
       ) dt ON true
       WHERE (dt.id IS NOT NULL AND dt.revoked_at IS NULL)
          OR EXISTS (
               SELECT 1 FROM sessions s
               WHERE s.device_id = d.id AND s.expire_date > NOW()
             )
       ORDER BY d.last_seen_at DESC NULLS LAST
       LIMIT 200`
    );
    res.json({ devices: result.rows });
  } catch (error) {
    console.error('[Auth Admin] devices error:', error);
    res.status(500).json({ error: 'Failed to list devices' });
  }
});

// POST /api/auth/admin/devices/:id/revoke — kill tokens + sessions for a device
router.post('/admin/devices/:id/revoke', requireAdmin, async (req, res) => {
  try {
    await revokeDeviceById(req.params.id);
    await audit('revoke', { user_id: req.session.user_id, ip: resolveIp(req), detail: `admin revoked device ${req.params.id}` });
    res.json({ success: true });
  } catch (error) {
    console.error('[Auth Admin] device revoke error:', error);
    res.status(500).json({ error: 'Failed to revoke device' });
  }
});

// GET /api/auth/admin/audit — login activity feed
router.get('/admin/audit', requireAdmin, async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 100, 1), 500);
    const userId = req.query.user_id || null;
    const params = [limit];
    let where = '';
    if (userId) {
      params.push(userId);
      where = 'WHERE la.user_id = $2';
    }
    const result = await pool.query(
      `SELECT la.id, la.user_id, la.ip, la.device_id, la.event, la.detail, la.created_at,
              u.username
       FROM login_audit la
       LEFT JOIN users u ON u.id = la.user_id
       ${where}
       ORDER BY la.created_at DESC
       LIMIT $1`,
      params
    );
    res.json({ entries: result.rows });
  } catch (error) {
    console.error('[Auth Admin] audit error:', error);
    res.status(500).json({ error: 'Failed to load audit log' });
  }
});

// GET /api/auth/admin/ips — known + blacklisted IPs
router.get('/admin/ips', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, ip, whitelisted, blacklisted, notes, last_auth_at, create_date, update_date
       FROM ip_addresses
       ORDER BY blacklisted DESC, update_date DESC
       LIMIT 300`
    );
    res.json({ ips: result.rows });
  } catch (error) {
    console.error('[Auth Admin] ips error:', error);
    res.status(500).json({ error: 'Failed to list IPs' });
  }
});

// POST /api/auth/admin/ips/:ip/unblock — lift a blacklist
router.post('/admin/ips/:ip/unblock', requireAdmin, async (req, res) => {
  try {
    const ip = decodeURIComponent(req.params.ip);
    const result = await pool.query(
      `UPDATE ip_addresses SET blacklisted = false, notes = NULL, update_date = NOW()
       WHERE ip = $1 RETURNING id`,
      [ip]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'IP not found' });
    await audit('revoke', { user_id: req.session.user_id, ip: resolveIp(req), detail: `admin unblocked IP ${ip}` });
    res.json({ success: true });
  } catch (error) {
    console.error('[Auth Admin] ip unblock error:', error);
    res.status(500).json({ error: 'Failed to unblock IP' });
  }
});

// POST /api/auth/admin/ips/:ip/block — manual block
router.post('/admin/ips/:ip/block', requireAdmin, async (req, res) => {
  try {
    const ip = decodeURIComponent(req.params.ip);
    const result = await pool.query(
      `INSERT INTO ip_addresses (ip, whitelisted, blacklisted, notes)
       VALUES ($1, false, true, 'Manually blocked by admin')
       ON CONFLICT (ip) DO UPDATE SET whitelisted = false, blacklisted = true,
         notes = 'Manually blocked by admin', update_date = NOW()
       RETURNING id`,
      [ip]
    );
    if (result.rows.length === 0) return res.status(500).json({ error: 'Failed to block IP' });
    await audit('blacklist', { user_id: req.session.user_id, ip: resolveIp(req), detail: `admin blocked IP ${ip}` });
    res.json({ success: true });
  } catch (error) {
    console.error('[Auth Admin] ip block error:', error);
    res.status(500).json({ error: 'Failed to block IP' });
  }
});

// ─── Session cleanup ─────────────────────────────────────────────
// Hourly sweep of expired sessions.
const SESSION_CLEANUP_MS = 60 * 60 * 1000;
async function runSessionCleanup() {
  try {
    const result = await pool.query('DELETE FROM sessions WHERE expire_date < NOW()');
    if (result.rowCount > 0) console.log(`[Auth] Cleaned ${result.rowCount} expired sessions`);
  } catch (err) {
    console.error('[Auth] Session cleanup error:', err.message);
  }
}
function startSessionCleanup() {
  setInterval(runSessionCleanup, SESSION_CLEANUP_MS);
}

module.exports = router;
module.exports.startSessionCleanup = startSessionCleanup;
// The first-run setup route signs its new admin in through the same cookie the
// login route sets; one implementation, so the two cannot drift.
module.exports.setSessionCookie = setSessionCookie;

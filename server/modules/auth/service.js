// ─── Auth Service ─────────────────────────────────────────────────
// Data access functions for the auth module.
// Each function is self-contained; import pool from the shared db layer.

const pool = require('../../db/pool');
const crypto = require('crypto');
const config = require('../../config');
const { resolveClientIp } = require('../../lib/net');

/**
 * Find a valid session by its cookie token.
 * Joins users table to return session + user data.
 * @param {string} token - The device_token cookie value
 * @returns {object|null} Session with user fields, or null
 */
async function findSession(token) {
  const result = await pool.query(
    `SELECT s.id, s.token, s.ip_address_id, s.device_id, s.user_id,
            s.create_date, s.expire_date,
            u.username, u.display_name, u.role
     FROM sessions s
     LEFT JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.expire_date > NOW()`,
    [token]
  );
  return result.rows[0] || null;
}

/**
 * Get or create an ip_addresses row by IP string.
 * @param {string} ip - The client IP address
 * @returns {object} The ip_addresses row
 */
async function findOrCreateIp(ip) {
  const result = await pool.query(
    `INSERT INTO ip_addresses (ip) VALUES ($1)
     ON CONFLICT (ip) DO UPDATE SET update_date = NOW()
     RETURNING id, ip, whitelisted, blacklisted, notes, last_auth_at`,
    [ip]
  );
  return result.rows[0];
}

/**
 * Get or create a devices row by device identifier.
 * @param {string} deviceId - The X-Device-ID header value
 * @returns {object|null} The devices row, or null if deviceId is null
 */
async function findOrCreateDevice(deviceId) {
  if (!deviceId) return null;
  const result = await pool.query(
    `INSERT INTO devices (device_id) VALUES ($1)
     ON CONFLICT (device_id) DO UPDATE SET update_date = NOW()
     RETURNING id, device_id, user_id`,
    [deviceId]
  );
  return result.rows[0];
}

/**
 * Bind a device to a user and refresh its last-seen metadata.
 * @param {string} deviceId - raw X-Device-ID
 * @param {string} userId
 * @param {string} ip
 */
async function bindDeviceToUser(deviceId, userId, ip) {
  if (!deviceId) return;
  await pool.query(
    `UPDATE devices
     SET user_id = $1, last_seen_at = NOW(), last_ip = $2, update_date = NOW()
     WHERE device_id = $3`,
    [userId, ip, deviceId]
  );
}

/**
 * Create a new session row.
 * @param {number} ipAddressId - FK to ip_addresses
 * @param {number|null} deviceId - FK to devices (nullable)
 * @param {number|null} userId - FK to users (nullable; null before login)
 * @param {number} [expireHours=72] - Session lifetime in hours
 * @returns {object} The created session with its token
 */
async function createSession(ipAddressId, deviceId, userId, expireHours = 72) {
  const crypto = require('crypto');
  const token = crypto.randomBytes(32).toString('hex');
  const expireDate = new Date(Date.now() + expireHours * 60 * 60 * 1000);

  const result = await pool.query(
    `INSERT INTO sessions (token, device_id, ip_address_id, user_id, expire_date)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, token, expire_date`,
    [token, deviceId || null, ipAddressId || null, userId || null, expireDate]
  );
  return result.rows[0];
}

/**
 * Delete a session by token.
 * @param {string} token
 */
async function deleteSession(token) {
  await pool.query('DELETE FROM sessions WHERE token = $1', [token]);
}

/**
 * Find a user by their username.
 * @param {string} username
 * @returns {object|null} Full user row, or null
 */
async function findUserByUsername(username) {
  const result = await pool.query(
    'SELECT id, username, display_name, password_hash, role, is_active, email FROM users WHERE username = $1',
    [username]
  );
  return result.rows[0] || null;
}

/**
 * Create a new user.
 * @param {string} username
 * @param {string} displayName
 * @param {string} passwordHash - Already-bcrypted password hash
 * @param {string} [role='member']
 * @returns {object} The created user (id, username, display_name, role)
 */
async function createUser(username, displayName, passwordHash, role = 'member') {
  const result = await pool.query(
    `INSERT INTO users (username, display_name, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING id, username, display_name, role`,
    [username, displayName, passwordHash, role]
  );
  return result.rows[0];
}

/**
 * Update last_login timestamp for a user.
 * @param {number} userId
 */
async function updateLastLogin(userId) {
  await pool.query('UPDATE users SET last_login = NOW() WHERE id = $1', [userId]);
}

/**
 * Resolve the client IP address for this request.
 * @param {object} req - Express request object
 * @returns {string} Clean IP string
 *
 * The peer's forwarding headers are only believed when the peer itself is a
 * trusted proxy (config.trustedProxies: loopback and Cloudflare by default, or
 * whatever the deployment configures). From any other peer they can be
 * spoofed, so the socket address is used instead.
 */
function resolveIp(req) {
  return resolveClientIp(req, config.trustedProxies);
}

/**
 * Resolve the device ID from request headers.
 * @param {object} req - Express request object
 * @returns {string|null} Device ID or null
 */
function resolveDeviceId(req) {
  return req.headers['x-device-id'] || null;
}

/**
 * Resolve the device token from request headers.
 * @param {object} req - Express request object
 * @returns {string|null} Device token or null
 */
function resolveDeviceToken(req) {
  return req.headers['x-device-token'] || null;
}

// ─── Device Tokens ────────────────────────────────────────────────
// Long-lived auto-login credentials. Only the sha256 hash is stored;
// the raw token is returned to the client exactly once at issue time.

const hashToken = (raw) => crypto.createHash('sha256').update(raw).digest('hex');

/**
 * Issue a device token for a device+user pair. Rotates any existing token.
 * @param {string} userId
 * @param {string} deviceId - raw X-Device-ID
 * @param {string} ip
 * @returns {Promise<string|null>} Raw token for the client, or null if no deviceId
 */
async function createDeviceToken(userId, deviceId, ip) {
  if (!deviceId) return null;
  const raw = crypto.randomBytes(32).toString('hex');
  const hash = hashToken(raw);
  await pool.query(
    `INSERT INTO device_tokens (token_hash, device_id, user_id, last_ip)
     VALUES ($1, (SELECT id FROM devices WHERE device_id = $2), $3, $4)
     ON CONFLICT (device_id, user_id)
     DO UPDATE SET token_hash = EXCLUDED.token_hash,
                   last_ip = EXCLUDED.last_ip,
                   last_seen_at = NOW(),
                   revoked_at = NULL
     RETURNING token_hash`,
    [hash, deviceId, userId, ip]
  );
  return raw;
}

/**
 * Find a valid (unrevoked) device token by its raw value.
 * @param {string} rawToken
 * @returns {Promise<object|null>} Row with user fields, or null
 */
async function findDeviceToken(rawToken) {
  if (!rawToken) return null;
  const result = await pool.query(
    `SELECT dt.id, dt.device_id, dt.user_id, dt.last_ip, dt.created_at,
            d.device_id AS device_identifier,
            u.username, u.display_name, u.role
     FROM device_tokens dt
     JOIN devices d ON d.id = dt.device_id
     JOIN users u ON u.id = dt.user_id
     WHERE dt.token_hash = $1 AND dt.revoked_at IS NULL
       AND u.is_active = true`,
    [hashToken(rawToken)]
  );
  return result.rows[0] || null;
}

/**
 * Revoke a single device token.
 * @param {string} deviceId - raw X-Device-ID
 * @param {string} userId
 */
async function revokeDeviceTokens(deviceId, userId) {
  if (!deviceId) return;
  await pool.query(
    `UPDATE device_tokens SET revoked_at = NOW()
     WHERE user_id = $1 AND device_id = (SELECT id FROM devices WHERE device_id = $2)`,
    [userId, deviceId]
  );
}

/**
 * Revoke every device token + session for a user (logout-all).
 * @param {string} userId
 */
async function revokeAllForUser(userId) {
  await pool.query(
    `UPDATE device_tokens SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
  await pool.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
}

/**
 * Revoke a device by database row id (admin UI). Kills its tokens and sessions.
 * @param {string} deviceRowId
 */
async function revokeDeviceById(deviceRowId) {
  await pool.query(
    `UPDATE device_tokens SET revoked_at = NOW()
     WHERE device_id = $1 AND revoked_at IS NULL`,
    [deviceRowId]
  );
  await pool.query('DELETE FROM sessions WHERE device_id = $1', [deviceRowId]);
}

// ─── Audit Log ────────────────────────────────────────────────────

/**
 * Append an entry to the login_audit table.
 * @param {string} event - login_success|login_fail|code_success|code_fail|register|
 *                         auto_login|logout|password_change|revoke|blacklist|bootstrap
 * @param {object} opts - { user_id, ip, device_id, detail }
 */
async function audit(event, opts = {}) {
  try {
    await pool.query(
      `INSERT INTO login_audit (user_id, ip, device_id, event, detail)
       VALUES ($1, $2, $3, $4, $5)`,
      [opts.user_id || null, opts.ip || null, opts.device_id || null, event, opts.detail || null]
    );
  } catch (err) {
    console.error('[Auth Audit] write failed:', err.message);
  }
}

// ─── Bootstrap ────────────────────────────────────────────────────
// There is deliberately no seeder. The first admin is created by
// POST /api/setup with the one-time token printed at boot (modules/setup), so
// a fresh install ships no default credentials at all.

module.exports = {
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
  hashToken,
};

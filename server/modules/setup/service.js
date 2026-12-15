// ─── First-run setup ──────────────────────────────────────────────
// A fresh database has no account and no default credentials. The first admin
// is created through a one-time token: printed in the boot log, valid until
// setup completes, then deleted. Nothing is seeded, so there is no default
// password to leak, forget, or leave in place.
//
// The token comes from SETUP_TOKEN / setup.token in the config file when a
// deployment wants to pin it, and is otherwise generated once and stored in
// app_settings.

const crypto = require('crypto');
const config = require('../../config');
const pool = require('../../db/pool');
const logger = require('../../lib/logger');

const TOKEN_KEY = 'setup_token';

/** Format a generated token so it is easy to read out: A1B2-C3D4-E5F6-7890. */
function formatToken(raw) {
  return String(raw).toUpperCase().replace(/(.{4})(?=.)/g, '$1-');
}

async function readStoredToken() {
  try {
    const result = await pool.query('SELECT value FROM app_settings WHERE key = $1', [TOKEN_KEY]);
    if (result.rows.length === 0) return null;
    const value = result.rows[0].value;
    if (typeof value === 'string') return value;
    return (value && value.token) || null;
  } catch {
    // No schema yet is a normal pre-install state, not an error.
    return null;
  }
}

async function storeToken(token) {
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [TOKEN_KEY, JSON.stringify(token)]
  );
}

/**
 * The token a first-run admin has to enter: a configured one always wins,
 * otherwise the stored one, otherwise a freshly generated one (stored, so the
 * value a client is checked against is the same value that was logged).
 */
async function resolveSetupToken() {
  if (config.setupToken) return String(config.setupToken);

  const stored = await readStoredToken();
  if (stored) return stored;

  const token = formatToken(crypto.randomBytes(8).toString('hex'));
  try {
    await storeToken(token);
  } catch (err) {
    logger.warn(`[Setup] could not store the setup token (${err.message}) — pin SETUP_TOKEN instead`);
  }
  return token;
}

/** Setup is required while no account exists at all. */
async function needsSetup() {
  try {
    const result = await pool.query('SELECT count(*)::int AS n FROM users');
    return result.rows[0].n === 0;
  } catch {
    // No table to count: the schema has not been applied. That is still "no
    // account exists", and reporting it beats a 500 the operator cannot read.
    return true;
  }
}

/** One-time means deleted the moment it is used. */
async function clearSetupToken() {
  if (config.setupToken) return; // a pinned token is the operator's business
  try {
    await pool.query('DELETE FROM app_settings WHERE key = $1', [TOKEN_KEY]);
  } catch (err) {
    logger.warn(`[Setup] could not clear the setup token: ${err.message}`);
  }
}

/**
 * Constant-time compare, and false for a missing/short value rather than
 * throwing — timingSafeEqual requires equal lengths.
 */
function tokenMatches(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided).trim().toUpperCase());
  const b = Buffer.from(String(expected).trim().toUpperCase());
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/** Say how to get in, at boot, only while there is nobody to sign in as. */
async function announceSetup() {
  if (!(await needsSetup())) return false;
  const token = await resolveSetupToken();
  logger.info('──────────────────────────────────────────────────────────');
  logger.info('First-run setup required — no account exists yet');
  logger.info(`Open the site and enter this setup token: ${token}`);
  logger.info('The token stops working the moment setup completes.');
  logger.info('──────────────────────────────────────────────────────────');
  return true;
}

module.exports = {
  TOKEN_KEY,
  formatToken,
  readStoredToken,
  resolveSetupToken,
  needsSetup,
  clearSetupToken,
  tokenMatches,
  announceSetup,
};

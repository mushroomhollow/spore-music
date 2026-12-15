// About module — server identity handshake.
//
// GET /api/about  → "Hello, this is who I am": version, release date, and
// (reserved) title/description/base_url from the `about` table.
//
// The auth routes reuse getServerVersion() so /api/auth/check + login carry
// only the version (never the full about payload).

const express = require('express');
const pool = require('../../db/pool');
const { version: appVersion } = require('../../../config/version');

const router = express.Router();

let cached = null;
let cachedAt = 0;
const CACHE_TTL_MS = 30_000;

/**
 * Read the about row. Returns a safe shape — never throws, so auth stays up
 * even if the table is missing (pre-migration) or the DB is unreachable.
 */
async function getServerVersion() {
  const now = Date.now();
  if (cached && now - cachedAt < CACHE_TTL_MS) return cached;
  try {
    const { rows } = await pool.query(
      'SELECT version, released_at, title, description, base_url FROM about WHERE id = 1'
    );
    const row = rows[0] || {};
    // One version number everywhere: VERSION is the source, so the row's own
    // version column is not reported. The row still carries this install's
    // title/description and the release date its deploy wrote.
    cached = {
      version: appVersion,
      released_at: row.released_at || null,
      title: row.title || '',
      description: row.description || '',
      base_url: row.base_url || '',
    };
  } catch (err) {
    console.error('[About] read failed (table missing?):', err.message);
    cached = { version: appVersion, released_at: null, title: '', description: '', base_url: '' };
  }
  cachedAt = now;
  return cached;
}

// Public — no auth required. It's the server's handshake.
router.get('/', async (req, res) => {
  try {
    const about = await getServerVersion();
    res.json(about);
  } catch (err) {
    console.error('[About] error:', err);
    res.status(500).json({ error: 'About lookup failed' });
  }
});

module.exports = router;
module.exports.getServerVersion = getServerVersion;

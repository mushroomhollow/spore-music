#!/usr/bin/env node
// Bump the server version recorded in the `about` table.
//
// Usage:  node scripts/bump-version.js <version>
//   e.g.   node scripts/bump-version.js 0.0.2
//
// Run this as part of a server deploy: it updates the version number and
// the released_at timestamp (now) in the single about row, so the
// /api/about handshake and /api/auth/* server_version reflect the deploy.
// The database is whatever server/config.js resolves: environment → the
// deployment's config file → the dev default.
//
// Reserved fields (title/description/base_url) are left untouched — only
// version + released_at are bumped.

const { Client } = require('pg');
const config = require('../config');
const { version: appVersion } = require('../../config/version');

async function main() {
  const requested = (process.argv[2] || '').trim();
  // VERSION at the repository root is the single source of truth. The argument
  // is kept because deploy scripts pass a tag, but it is only checked against
  // VERSION — a release bumps VERSION, and nothing else may label a build.
  if (requested && requested.replace(/^v/, '') !== appVersion) {
    console.warn(`! asked to record ${requested} but VERSION is ${appVersion} — recording VERSION.`);
    console.warn('  A release sets VERSION (and the Android versionName follows it); the tag should match it.');
  }

  // Same settings the server uses: environment → config file → defaults. On a
  // dev box that means spore_music_dev; a deployment's config file points at
  // its own database, so there is no PG_DATABASE to export by hand.
  const client = new Client({
    database: config.db.database,
    user: config.db.user,
    password: config.db.password,
    host: config.db.host,
    port: config.db.port,
  });

  try {
    await client.connect();
    await client.query(
      `INSERT INTO about (id, version, released_at)
       VALUES (1, $1, now())
       ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, released_at = now()`,
      [appVersion]
    );
    const { rows } = await client.query(
      'SELECT version, released_at FROM about WHERE id = 1'
    );
    console.log(`✓ about row updated: version=${rows[0].version} released_at=${rows[0].released_at.toISOString()}`);
  } catch (err) {
    console.error('✗ bump-version failed:', err.message);
    process.exit(1);
  } finally {
    await client.end();
  }
}

main();

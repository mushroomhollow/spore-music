#!/usr/bin/env node
/**
 * Periodic PostgreSQL backup to the music root.
 * Uses the admin-set default music path (Settings → Library) when one is
 * configured, else the config default. Run via cron or manually.
 *
 * Usage: node server/scripts/backup-db.js
 */
const path = require('path');
const { execSync } = require('child_process');
const fs = require('fs');

// Load server config for DB creds and the fallback music path
const config = require('../config');
const pool = require('../db/pool');

(async () => {
  // Resolve the admin-set music root (fallback to config default)
  let backupDir = config.defaultMusicPath;
  try {
    const r = await pool.query("SELECT value FROM app_settings WHERE key = 'default_music_path'");
    if (r.rows.length > 0 && typeof r.rows[0].value === 'string' && r.rows[0].value) {
      backupDir = r.rows[0].value;
    }
  } catch { /* fall back to config default */ }
  await pool.end();

  const filename = `spore_music_${config.env}.sql.gz`;
  const outPath = path.join(backupDir, filename);

  // Ensure backup directory exists
  fs.mkdirSync(backupDir, { recursive: true });

  const { host, port, database, user, password } = config.db;

  // PGPASSWORD env var lets pg_dump authenticate non-interactively
  const cmd = [
    `PGPASSWORD='${password.replace(/'/g, "'\\''")}'`,
    'pg_dump',
    `-h ${host}`,
    `-p ${port}`,
    `-U ${user}`,
    '-d', database,
    '--no-owner',
    '--no-acl',
    '--compress=9',   // built-in gzip compression
    `-f ${outPath.replace(/'/g, "'\\''")}`,
  ].join(' ');

  console.log(`[backup-db] Backing up ${database} to ${outPath}...`);

  try {
    execSync(cmd, { stdio: 'pipe', timeout: 120000 });
    const size = (fs.statSync(outPath).size / 1024 / 1024).toFixed(1);
    console.log(`[backup-db] Done — ${size} MB`);
  } catch (err) {
    console.error('[backup-db] Failed:', err.message);
    process.exit(1);
  }
})();

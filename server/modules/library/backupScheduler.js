// ─── Database Backup Scheduler ─────────────────────────────────
// Runs pg_dump to the music root in the background, triggered by server activity.
// Checks once per request whether 24h have passed since the last backup.
// Fire-and-forget — never blocks a request.
//
// Uses the admin-set default music root (Settings → Library) via getMusicRoot(),
// so backups land in whatever root the admin configured. The backup file path
// is written to a timestamp file so we can detect staleness across restarts.

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const config = require('../../config');
const { getMusicRoot } = require('../settings/service');

const INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours

let running = false;

async function getLastBackupTime() {
  try {
    const dir = await getMusicRoot();
    const t = fs.readFileSync(path.join(dir, '.last-backup'), 'utf8').trim();
    return parseInt(t, 10) || 0;
  } catch { return 0; }
}

async function markBackupDone() {
  try {
    const dir = await getMusicRoot();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.last-backup'), String(Date.now()));
  } catch {}
}

async function spawnBackup() {
  if (running) return;
  running = true;

  const dir = await getMusicRoot();
  const { host, port, database, user, password } = config.db;
  const filename = `spore_music_${config.env}.sql.gz`;
  const outPath = path.join(dir, filename);

  fs.mkdirSync(dir, { recursive: true });

  const proc = spawn('pg_dump', [
    '-h', host,
    '-p', String(port),
    '-U', user,
    '-d', database,
    '--no-owner',
    '--no-acl',
    '--compress=9',
    '-f', outPath,
  ], {
    env: { ...process.env, PGPASSWORD: password },
    stdio: 'ignore',
  });

  proc.on('close', async (code) => {
    if (code === 0) {
      await markBackupDone();
      console.log(`[backup] DB backed up to ${outPath}`);
    } else {
      console.error(`[backup] pg_dump exited with code ${code}`);
    }
    running = false;
  });

  proc.on('error', (err) => {
    console.error('[backup] Failed to start pg_dump:', err.message);
    running = false;
  });
}

// ── Kickoff on server start ────────────────────────────────────
async function kickoff() {
  const elapsed = Date.now() - await getLastBackupTime();
  if (elapsed >= INTERVAL_MS) {
    console.log('[backup] Last backup is stale — starting...');
    await spawnBackup();
  }
}

// ── Express middleware: lightweight check per request ───────────
function middleware(req, res, next) {
  (async () => {
    if (!running) {
      const elapsed = Date.now() - await getLastBackupTime();
      if (elapsed >= INTERVAL_MS) {
        await spawnBackup();
      }
    }
  })().catch((e) => console.error('[backup] middleware error:', e.message));
  next();
}

module.exports = { kickoff, middleware };

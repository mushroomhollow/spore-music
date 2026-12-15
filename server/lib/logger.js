// ─── Server Logger ────────────────────────────────────────────────
// Structured logging to stderr + a rotating file at <server>/logs/spore-server.log.
// Logs to stderr (not stdout) so any stdout JSON result protocol stays clean.
//
// Usage:
//   const logger = require('../lib/logger');
//   logger.info('message', { extra: 'data' });
//   logger.error('failure', { message: err.message, stack: err.stack });
//
// Level from env: LOG_LEVEL=debug|info|warn|error (default info).

const fs = require('fs');
const path = require('path');
const util = require('util');

const LOG_DIR = require('../config').logDir;
const LOG_FILE = path.join(LOG_DIR, 'spore-server.log');
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_BACKUPS = 3;

// Level ordering for filtering.
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const configuredLevel = LEVELS[String(process.env.LOG_LEVEL || 'info').toLowerCase()] ?? LEVELS.info;

let stream = null;
function getStream() {
  if (stream) return stream;
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    stream = fs.createWriteStream(LOG_FILE, { flags: 'a' });
  } catch {
    stream = null; // fall back to stderr-only if we can't write the file
  }
  return stream;
}

function rotate() {
  if (!fs.existsSync(LOG_FILE)) return;
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const backup = `${LOG_FILE}.${ts}`;
  try {
    stream && stream.end();
    stream = null;
    fs.renameSync(LOG_FILE, backup);
    // Prune old backups beyond MAX_BACKUPS.
    const backups = fs.readdirSync(LOG_DIR)
      .filter(f => f.startsWith('spore-server.log.') && f !== 'spore-server.log')
      .sort();
    while (backups.length > MAX_BACKUPS) {
      fs.unlinkSync(path.join(LOG_DIR, backups.shift()));
    }
    getStream();
  } catch { /* ignore rotate errors */ }
}

function emit(level, msg, meta) {
  if (LEVELS[level] < configuredLevel) return;

  const time = new Date().toISOString();
  const line = meta !== undefined
    ? `${time} [${level.toUpperCase()}] ${msg} ${safe(meta)}`
    : `${time} [${level.toUpperCase()}] ${msg}`;

  // stderr always.
  process.stderr.write(line + '\n');

  // Rotating file, if available.
  const s = getStream();
  if (s) {
    try {
      const stat = fs.statSync(LOG_FILE);
      if (stat.size > MAX_BYTES) rotate();
    } catch { /* ignore */ }
    s.write(line + '\n');
  }
}

function safe(v) {
  try {
    return typeof v === 'string' ? v : JSON.stringify(v);
  } catch {
    return util.inspect(v);
  }
}

module.exports = {
  debug: (msg, meta) => emit('debug', msg, meta),
  info: (msg, meta) => emit('info', msg, meta),
  warn: (msg, meta) => emit('warn', msg, meta),
  error: (msg, meta) => emit('error', msg, meta),
};

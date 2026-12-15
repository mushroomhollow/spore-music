/**
 * Spore-Music server configuration.
 *
 * Every value is resolved the same way: environment variable → the deployment's
 * config file (config/spore-music.config.json, see config/load.js) → the
 * fallback below. Nothing here is specific to one machine: the defaults are
 * generic paths and ports, and the file or the environment supplies the rest.
 */
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pick, envName, CONFIG_PATH } = require('../config/load');

const isProd = envName === 'production';

// Peer addresses whose X-Real-IP / X-Forwarded-For / CF-Connecting-IP headers
// are believed: loopback (a reverse proxy on the same host) and Cloudflare's
// published ranges. Anything else is treated as the client's real address, so a
// client that reaches the app directly cannot forge where it came from.
const DEFAULT_TRUSTED_PROXIES = [
  '127.0.0.1',
  '::1',
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
];

function toInt(value, fallback) {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * A yes/no setting. Accepts a real boolean from the config file and the usual
 * spellings from an environment variable; anything unrecognised keeps the
 * fallback, so a typo can never switch a feature on by accident.
 */
function toBool(value, fallback = false) {
  if (typeof value === 'boolean') return value;
  if (value === undefined || value === null || value === '') return fallback;
  const text = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(text)) return true;
  if (['false', '0', 'no', 'off'].includes(text)) return false;
  return fallback;
}

/** A list setting: comma-separated in the environment, an array in the file. */
function toList(value) {
  if (value === undefined || value === null || value === '') return [];
  if (Array.isArray(value)) return value.map((v) => String(v).trim()).filter(Boolean);
  return String(value).split(',').map((v) => v.trim()).filter(Boolean);
}

function resolveDir(envKey, key, fallback) {
  const configured = pick(envKey, key[0], key[1], '');
  const dir = configured ? String(configured) : fallback;
  return path.isAbsolute(dir) ? dir : path.resolve(__dirname, dir);
}

/**
 * A stable session secret: without one, every restart signs all sessions out.
 * A configured value wins; otherwise one is generated once and kept in the data
 * directory (mode 600), so an install nobody configured still behaves.
 */
function resolveSessionSecret(dataDir) {
  const configured = pick('SESSION_SECRET', 'session', 'secret', '');
  if (configured) return String(configured);

  const secretFile = path.join(dataDir, 'session.secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
  } catch (err) {
    console.warn(`[config] Could not persist a session secret in ${dataDir}: ${err.message}`);
    return crypto.randomBytes(32).toString('hex');
  }
}

const dataDir = resolveDir('DATA_DIR', ['storage', 'dataDir'], path.join(__dirname, 'data'));

// Logs sit next to the server by default (as they always have); a container
// points LOG_DIR at a mounted volume so they survive a recreate.
const logDir = resolveDir('LOG_DIR', ['storage', 'logDir'], path.join(__dirname, 'logs'));
// APKs this deployment can hand out: the directory the web container serves at
// /apk. In a container it is a read-only mount; on a bare install it is the
// checkout's client/public/apk, which is where the build writes.
const apkDir = resolveDir('APK_DIR', ['storage', 'apkDir'], path.join(__dirname, '..', 'client', 'public', 'apk'));

const trustedProxies = (() => {
  const configured = toList(pick('TRUSTED_PROXIES', 'server', 'trustedProxies', []));
  return configured.length > 0 ? configured : DEFAULT_TRUSTED_PROXIES;
})();

const config = {
  env: envName,
  isProd,
  configPath: CONFIG_PATH,

  // Server
  port: toInt(pick('PORT', 'server', 'port', isProd ? 4071 : 3071), isProd ? 4071 : 3071),
  // Only needed when the UI is served from another origin. Empty = same-origin
  // (the default shape: the web container, or the API's own /api) → no CORS.
  corsOrigin: pick('CORS_ORIGIN', 'server', 'corsOrigin', ''),
  // What this server calls itself in the UI. Empty = the browser's hostname.
  siteName: pick('SITE_NAME', 'server', 'siteName', ''),
  // IPs/CIDRs whose forwarded-for headers are honoured; "*" trusts any peer
  // (only correct when the app is reachable solely through a proxy you run).
  trustedProxies,

  // Session
  sessionSecret: resolveSessionSecret(dataDir),
  sessionExpireHours: toInt(pick('SESSION_EXPIRE_HOURS', 'session', 'expireHours', 72), 72),

  // Library roots — the defaults for a library the admin has not pointed
  // somewhere else in Settings → Library (app_settings wins over these).
  defaultMusicPath: pick('DEFAULT_MUSIC_PATH', 'library', 'musicPath', '/srv/spore-music/library/music'),
  podcastPath: pick('PODCAST_PATH', 'library', 'podcastPath', '/srv/spore-music/library/podcasts'),
  audiobookPath: pick('AUDIOBOOK_PATH', 'library', 'audiobookPath', '/srv/spore-music/library/audiobooks'),

  // Library scan: files handled per batch in the background scan job.
  scanBatchSize: toInt(pick('SCAN_BATCH_SIZE', 'library', 'scanBatchSize', 50), 50),

  // Database connection
  db: {
    host: pick('PG_HOST', 'database', 'host', 'localhost'),
    port: toInt(pick('PG_PORT', 'database', 'port', 5432), 5432),
    database: pick('PG_DATABASE', 'database', 'name', isProd ? 'spore_music' : 'spore_music_dev'),
    user: pick('PG_USER', 'database', 'user', 'admin'),
    // No secret default: an install that never configured a database password
    // fails loudly at the first query instead of pretending to connect.
    password: pick('PG_PASSWORD', 'database', 'password', ''),
  },

  // First-run setup: a fixed token is optional. Leave it unset and one is
  // generated once, printed at boot and deleted when setup completes.
  setupToken: pick('SETUP_TOKEN', 'setup', 'token', ''),

  // Usage reporting to an admin console (spore-admin docs/METRICS-API.md).
  //
  // OFF unless all three of enabled, url and key are present — a fresh clone, a
  // fork and a self-hoster with no console must send nothing, ever. There is no
  // default URL: the console address is configuration, never a code constant.
  // The key belongs in the deployment's environment; it is never shipped here.
  metrics: {
    enabled: toBool(pick('METRICS_ENABLED', 'metrics', 'enabled', false)),
    url: String(pick('METRICS_URL', 'metrics', 'url', '') || '').trim(),
    key: String(pick('METRICS_KEY', 'metrics', 'key', '') || '').trim(),
    periodSeconds: toInt(pick('METRICS_PERIOD', 'metrics', 'periodSeconds', 60), 60),
    // A separate decision from reporting at all: with it on a report names each
    // logged-in user's request and view counts, with it off (the default, and
    // what the public documentation promises) a report identifies nobody.
    includeUsers: toBool(pick('METRICS_INCLUDE_USERS', 'metrics', 'includeUsers', false)),
  },

  // Writable state that is not the library: the generated session secret and,
  // by default, the logs.
  dataDir,
  apkDir,
  logDir,
};

module.exports = config;

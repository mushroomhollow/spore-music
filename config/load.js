/**
 * One place for a deployment's settings.
 *
 * The server and the maintenance scripts read this file, so a self-hoster
 * edits one file instead of a pile of .env files. Environment variables always
 * win over the file, so container and systemd setups can ignore it entirely.
 *
 * File location (first match):
 *   1. $SPORE_MUSIC_CONFIG
 *   2. <repo>/config/spore-music.config.json   (gitignored)
 *
 * Shape — `default` is merged with the section named after NODE_ENV, key by
 * key, so an environment section only carries the values it changes:
 *
 *   {
 *     "default":     { "server": {...}, "database": {...}, "library": {...} },
 *     "development": { "server": { "port": 3071 } },
 *     "production":  { }
 *   }
 */
const fs = require('fs');
const path = require('path');

const CONFIG_PATH =
  process.env.SPORE_MUSIC_CONFIG || path.join(__dirname, 'spore-music.config.json');

function readConfigFile() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return {};
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch (err) {
    console.error(`[config] Could not read ${CONFIG_PATH}: ${err.message}`);
    return {};
  }
}

const file = readConfigFile();
const envName = process.env.NODE_ENV || 'development';

/**
 * Merge `default` with the NODE_ENV section. A plain spread would replace a
 * whole section (so `development: { database: { name } }` would silently drop
 * host/user/port), which is exactly the kind of half-configured install this
 * file is meant to prevent — merge one level deeper instead.
 */
function mergeSections() {
  const base = file.default || {};
  const override = file[envName] || {};
  const out = { ...base };
  for (const [section, values] of Object.entries(override)) {
    if (values && typeof values === 'object' && !Array.isArray(values)) {
      out[section] = { ...(base[section] || {}), ...values };
    } else {
      out[section] = values;
    }
  }
  return out;
}

const active = mergeSections();

/** Value from the config file only, or undefined. */
function fromFile(section, key) {
  const group = active[section];
  return group && group[key] !== undefined ? group[key] : undefined;
}

/**
 * Resolve a setting: env var → config file → default.
 * An empty environment variable counts as unset, so a compose file or systemd
 * unit can leave a key blank without blanking the value.
 */
function fromEnv(envName) {
  const value = process.env[envName];
  return value !== undefined && value !== '' ? value : undefined;
}

function pick(envKey, section, key, fallback) {
  const envValue = fromEnv(envKey);
  if (envValue !== undefined) return envValue;

  const fileValue = fromFile(section, key);
  if (fileValue !== undefined) return fileValue;

  return fallback;
}

/** Same as pick(), but throws a readable error when nothing is configured. */
function required(envKey, section, key, hint) {
  const value = pick(envKey, section, key, undefined);
  if (value === undefined || value === '') {
    const where = `${envKey} or ${section}.${key} in ${CONFIG_PATH}`;
    throw new Error(`${where} is required.${hint ? ` ${hint}` : ''}`);
  }
  return value;
}

module.exports = { CONFIG_PATH, file, envName, active, pick, required };

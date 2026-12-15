/**
 * The one version number.
 *
 * VERSION at the repository root is the single hand-edited source: the server
 * reports it from /api/health and /api/about, the client build bakes it in
 * (vite.config.js), and the Android app derives its versionName from the same
 * file. Nothing else may define a version — three numbers that disagree is how
 * a partial upgrade becomes invisible.
 */
const fs = require('fs');
const path = require('path');

const VERSION_FILE = path.join(__dirname, '..', 'VERSION');

function readVersion() {
  try {
    const raw = fs.readFileSync(VERSION_FILE, 'utf8').trim();
    return raw || '0.0.0';
  } catch {
    // A checkout without VERSION is not a release; say so rather than inventing.
    return '0.0.0';
  }
}

const version = readVersion();

module.exports = { version, readVersion, VERSION_FILE };

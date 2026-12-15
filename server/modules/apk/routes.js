// ─── APK Routes ───────────────────────────────────────────────
// What this deployment can actually hand to a phone.
//
// The builds themselves are made by `docker compose --profile build run --rm builder
// build` (or the same script on a host with a JDK), which writes into the directory
// the web container serves at /apk. This module only reports what is there, so the
// panel can offer what exists instead of guessing at one filename derived from
// VERSION — a guess that is wrong the moment the version is bumped but no build has
// been made for it, and blind to every earlier build a phone might still be running.
//
// The directory is mounted read-only into this container (APK_DIR). It is normal for
// it to be absent or empty: an install that has never built an APK has no APKs.

const express = require('express');
const fs = require('fs');
const path = require('path');
const config = require('../../config');
const { requireSession } = require('../auth/middleware');

const router = express.Router();

const APK_NAME = /^spore-music-v(.+)\.apk$/;

/**
 * Metadata the build wrote beside its own artifact.
 *
 * It exists so this endpoint does not have to open a 100 MB APK to answer a question
 * about it: versionCode needs the Android toolchain (which the server does not have)
 * and the SHA-256 is expensive. Missing or unreadable is not an error — the listing
 * falls back to what the filesystem can say on its own.
 */
function readSidecar(apkPath) {
  try {
    return JSON.parse(fs.readFileSync(`${apkPath}.json`, 'utf8'));
  } catch {
    return {};
  }
}

function listBuilds() {
  const dir = config.apkDir;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }

  const builds = [];
  for (const name of names) {
    const match = APK_NAME.exec(name);
    if (!match) continue;
    const apkPath = path.join(dir, name);
    let stat;
    try {
      stat = fs.statSync(apkPath);
    } catch {
      continue;
    }
    const sidecar = readSidecar(apkPath);
    builds.push({
      file: name,
      version: sidecar.version || match[1],
      versionCode: sidecar.versionCode ?? null,
      size: stat.size,
      sha256: sidecar.sha256 || null,
      signer: sidecar.signer || null,
      builtAt: sidecar.builtAt || stat.mtime.toISOString(),
    });
  }

  // Newest first. versionCode is the number Android actually compares, so it sorts
  // better than the version string; builds made before sidecars existed fall back to
  // modification time rather than being dropped.
  builds.sort((a, b) => {
    if (a.versionCode != null && b.versionCode != null) return b.versionCode - a.versionCode;
    return String(b.builtAt).localeCompare(String(a.builtAt));
  });
  return builds;
}

// ─── GET /api/apk ─────────────────────────────────────────────
router.get('/', requireSession, async (req, res) => {
  try {
    const builds = listBuilds();
    res.json({
      builds,
      latest: builds[0] || null,
      // Where the web container serves them; the panel links to this.
      servedAt: '/apk/',
    });
  } catch (error) {
    console.error('[APK] List error:', error);
    res.status(500).json({ error: 'Failed to list builds' });
  }
});

module.exports = router;

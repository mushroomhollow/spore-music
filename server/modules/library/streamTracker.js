// ─── Active stream tracker ─────────────────────────────────────
// Tracks in-flight audio stream responses + their source streams so
// delete operations can kill them before removing the underlying file.
// Without this, a file deleted over the CIFS mount while a client is
// streaming it gets silly-renamed by Samba into a .__smbfile_* temp
// that lingers until the handle closes (destroying only the response
// leaves the piped read stream's fd open).
//
// Keys are namespaced: 'track:<trackId>' and 'episode:<episodeId>'.

const fs = require('fs');
const path = require('path');

const streams = new Map(); // key -> Set<{ res, src }>

function trackStream(key, res, src) {
  if (!streams.has(key)) streams.set(key, new Set());
  const entry = { res, src };
  streams.get(key).add(entry);
  const untrack = () => {
    const set = streams.get(key);
    if (!set) return;
    set.delete(entry);
    if (set.size === 0) streams.delete(key);
  };
  // Response closed/finished/errored for ANY reason (client abort, seek,
  // delete kill, normal end) → force-release the source's fd. Node's pipe()
  // does NOT destroy the source when the destination closes, so without
  // this an orphaned fd would keep the file open invisibly (the tracker
  // no longer sees it) and Samba would silly-rename at unlink time.
  const releaseSrc = () => {
    if (src && typeof src.destroy === 'function') src.destroy();
  };
  res.on('finish', releaseSrc);
  res.on('close', releaseSrc);
  res.on('error', releaseSrc);
  // Untrack only once the fd is actually released (src 'close' fires on
  // autoClose after end/destroy). This keeps the entry visible to
  // destroyStreams for as long as the fd exists.
  if (src) {
    src.on('close', untrack);
    src.on('error', untrack);
  } else {
    res.on('close', untrack);
  }
}

/**
 * Destroy all active streams for the given key(s): the response socket
 * AND the source read stream (so its fd closes). Returns how many
 * streams were killed — callers should wait a beat for the filesystem
 * handles to close before unlinking the file.
 */
function destroyStreams(keys) {
  const list = Array.isArray(keys) ? keys : [keys];
  let killed = 0;
  for (const key of list) {
    const set = streams.get(key);
    if (!set) continue;
    for (const { res, src } of [...set]) {
      res.destroy();
      if (src && typeof src.destroy === 'function') src.destroy();
      killed++;
    }
    streams.delete(key);
  }
  return killed;
}

/**
 * Remove Samba silly-rename leftovers (.__smbfile_*) in a directory.
 * Always safe: the parked inode lives on through any open handle even
 * after its name is unlinked, so no client is harmed.
 */
function sweepSambaTemps(dir) {
  if (!dir) return;
  let entries;
  try { entries = fs.readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (name.startsWith('.__smbfile_')) {
      try { fs.rmSync(path.join(dir, name), { force: true }); } catch { /* ignore */ }
    }
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * Delete a media file that may be actively streamed, without leaving
 * Samba silly-rename temps behind:
 * 1. kill tracked streams on the key
 * 2. rename the file away — the original path is gone, so no retrying
 *    client (browsers re-open streams immediately) can open it
 * 3. kill any streams that raced in between 1 and 2
 * 4. wait for the CIFS kernel handles to close (closetimeo=1s)
 * 5. unlink — with no open handles Samba unlinks immediately, no temp
 * 6. sweep leftovers now and again 2s later (covers other SMB clients
 *    and any async temp creation)
 */
async function deleteFileSafely(key, fullPath) {
  destroyStreams(key);
  const ghost = fullPath + '.deleting-' + Date.now();
  try { fs.renameSync(fullPath, ghost); } catch { /* file may already be gone */ }
  destroyStreams(key);
  await sleep(1200);
  try { fs.rmSync(ghost, { force: true }); } catch { /* ignore */ }
  const dir = path.dirname(fullPath);
  sweepSambaTemps(dir);
  setTimeout(() => sweepSambaTemps(dir), 2000);
}

module.exports = { trackStream, destroyStreams, sweepSambaTemps, deleteFileSafely };

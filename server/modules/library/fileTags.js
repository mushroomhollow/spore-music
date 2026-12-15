// ─── File Tag Writing (shared) ──────────────────────────────────
// Batches write-tags.py invocations so multiple files' embedded metadata can be
// written in a single python subprocess call. Used by the library scan when a
// library's "Override metadata" toggle is on.
//
// By default only MISSING fields are written (gap-fill). Pass { overwrite: true }
// to replace existing values instead.

const { spawn } = require('child_process');
const path = require('path');

const SCRIPT_DIR = path.join(__dirname, '../../scripts');

/**
 * Write tags into a batch of files via write-tags.py.
 * @param {Array<{path:string, fields:Object}>} ops
 * @param {{overwrite?:boolean}} [opts]
 * @returns {Promise<{ok:number, errors:number}>}
 */
function writeTagsBatch(ops, { overwrite = false } = {}) {
  if (!ops || ops.length === 0) return Promise.resolve({ ok: 0, errors: 0 });
  const payload = overwrite ? ops.map((o) => ({ ...o, overwrite: true })) : ops;
  return new Promise((resolve) => {
    const proc = spawn('uv', ['run', 'python3', 'write-tags.py'], {
      cwd: SCRIPT_DIR,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    proc.stdout.on('data', (d) => { stdout += d.toString(); });
    proc.on('error', () => resolve({ ok: 0, errors: ops.length }));
    proc.on('close', () => {
      let ok = 0, errors = 0;
      for (const line of stdout.trim().split('\n')) {
        if (!line) continue;
        try {
          const r = JSON.parse(line);
          if (r.ok) ok += 1; else errors += 1;
        } catch { /* ignore */ }
      }
      resolve({ ok, errors });
    });
    proc.stdin.write(JSON.stringify(payload));
    proc.stdin.end();
  });
}

module.exports = { writeTagsBatch };

// ─── Library scan routes ───────────────────────────────────────
// Starts and reports the three library-wide scans. Behaviour (root path,
// whether the scan may search for missing external links, whether it may write
// metadata back into files) is driven by the per-library settings in
// Settings → Library. Every scan runs server-side; these routes only kick it
// off and report progress.

const express = require('express');
const { requireSession, requireAdmin } = require('../../auth/middleware');
const scanEngine = require('../scanEngine');

const router = express.Router();

// ─── GET /api/library/scan/status ──────────────────────────────
// Status of all three scans: { music, audiobooks, podcasts }.
router.get('/scan/status', requireSession, (req, res) => {
  res.json(scanEngine.getStatus());
});

// ─── POST /api/library/scan/start/:library ─────────────────────
// Start a scan for one library (music | audiobooks | podcasts). Admin only.
router.post('/scan/start/:library', requireSession, requireAdmin, (req, res) => {
  const { library } = req.params;
  const r = scanEngine.start(library);
  if (r.error) return res.status(400).json({ error: r.error });
  if (r.already) {
    return res.status(409).json({ error: `A ${library} scan is already running`, job: r.job });
  }
  res.json({ status: 'queued', job: r.job });
});

// ─── POST /api/library/scan/cancel/:library ────────────────────
// Request cancellation; the scan stops at its next boundary. Admin only.
router.post('/scan/cancel/:library', requireSession, requireAdmin, (req, res) => {
  const cancelled = scanEngine.cancel(req.params.library);
  res.json({ cancelled });
});

module.exports = router;
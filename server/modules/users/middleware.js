// ─── Users Middleware ─────────────────────────────────────────────
// Reusable admin verification for the users module.
// Re-exports requireAdmin from the auth module for convenient importing.

const { requireAdmin } = require('../auth/middleware');

module.exports = { requireAdmin };

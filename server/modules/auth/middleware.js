// ─── Auth Middleware ──────────────────────────────────────────────
// Express middleware for session validation, admin checks, and
// blacklist enforcement. Uses the auth service layer.

const { findSession, findOrCreateIp, resolveIp } = require('./service');

/**
 * Require a valid authenticated session.
 * Reads device_token cookie, validates against sessions table.
 * Sets req.session on success. Returns 401 on failure.
 */
async function requireSession(req, res, next) {
  try {
    const deviceToken = req.cookies.device_token;
    if (!deviceToken) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const session = await findSession(deviceToken);
    if (!session) {
      return res.status(401).json({ error: 'Session expired or invalid' });
    }

    req.session = session;
    next();
  } catch (error) {
    console.error('[Auth Middleware] requireSession error:', error);
    res.status(500).json({ error: 'Authentication check failed' });
  }
}

/**
 * Require an admin-level session.
 * Chains on requireSession, then checks role === 'admin'.
 * Returns 403 if not admin.
 */
async function requireAdmin(req, res, next) {
  try {
    const deviceToken = req.cookies.device_token;
    if (!deviceToken) {
      return res.status(401).json({ error: 'Not authenticated' });
    }

    const session = await findSession(deviceToken);
    if (!session) {
      return res.status(401).json({ error: 'Session expired or invalid' });
    }

    if (session.role !== 'admin') {
      return res.status(403).json({ error: 'Admin access required' });
    }

    req.session = session;
    next();
  } catch (error) {
    console.error('[Auth Middleware] requireAdmin error:', error);
    res.status(500).json({ error: 'Authorization check failed' });
  }
}

/**
 * Blacklist check — look up the request IP in ip_addresses.
 * Returns 403 if the IP is blacklisted, otherwise continues.
 */
async function blacklistCheck(req, res, next) {
  try {
    const ip = resolveIp(req);
    const ipRec = await findOrCreateIp(ip);

    if (ipRec.blacklisted) {
      console.log(`[Blacklist] Blocked request from ${ip}`);
      return res.status(403).send('Access Denied');
    }

    req.clientIp = ip;
    req.ipRecord = ipRec;
    next();
  } catch (error) {
    console.error('[Blacklist] Error:', error);
    // On error, allow through rather than locking everyone out
    next();
  }
}

module.exports = {
  requireSession,
  requireAdmin,
  blacklistCheck,
};

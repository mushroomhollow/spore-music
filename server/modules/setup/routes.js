// ─── First-run setup routes ───────────────────────────────────────
// GET  /api/setup/status → { needsSetup }            (public: no account exists)
// POST /api/setup        → create the first admin    (only while needsSetup)
//
// Both are deliberately outside the access-code gate: there is nothing to
// authenticate against yet, and the setup token is the credential.

const express = require('express');
const bcrypt = require('bcryptjs');
const router = express.Router();

const { needsSetup, resolveSetupToken, clearSetupToken, tokenMatches } = require('./service');
const {
  createUser,
  findOrCreateIp,
  findOrCreateDevice,
  createSession,
  createDeviceToken,
  bindDeviceToUser,
  resolveIp,
  resolveDeviceId,
  audit,
} = require('../auth/service');
const { setSessionCookie } = require('../auth/routes');
const config = require('../../config');
const { version: appVersion } = require('../../../config/version');

const USERNAME_RE = /^[a-zA-Z0-9._-]{3,64}$/;
const MIN_PASSWORD = 8;

router.get('/status', async (req, res) => {
  try {
    res.json({ needsSetup: await needsSetup(), server_version: appVersion });
  } catch (err) {
    console.error('[Setup] status error:', err.message);
    res.status(500).json({ error: 'Could not read setup state' });
  }
});

router.post('/', async (req, res) => {
  try {
    // Refuse once anybody exists: this is a bootstrap, not a way to add
    // accounts, and replaying it must not work.
    if (!(await needsSetup())) {
      return res.status(409).json({ error: 'This instance is already set up — sign in instead.' });
    }

    const { token, username, password } = req.body || {};
    const displayName = String((req.body && req.body.display_name) || '').trim();

    const expected = await resolveSetupToken();
    if (!tokenMatches(token, expected)) {
      await audit('setup_fail', {
        ip: resolveIp(req),
        device_id: resolveDeviceId(req),
        detail: 'bad setup token',
      });
      return res.status(403).json({
        error: 'That setup token is not correct. It is printed in the server log — see docs/INSTALL.md.',
      });
    }

    const name = String(username || '').trim();
    if (!USERNAME_RE.test(name)) {
      return res.status(400).json({
        error: 'Username must be 3–64 characters: letters, numbers, dot, dash or underscore.',
      });
    }
    if (!password || String(password).length < MIN_PASSWORD) {
      return res.status(400).json({ error: `Password must be at least ${MIN_PASSWORD} characters.` });
    }

    const passwordHash = await bcrypt.hash(String(password), 10);
    const user = await createUser(name, displayName || name, passwordHash, 'admin');

    // Sign the browser that ran setup in, through the same device-token flow
    // every other client uses. Its IP is deliberately *not* whitelisted: an IP
    // is not an authorisation, and every device behind one NAT would inherit it.
    const ip = resolveIp(req);
    const deviceId = resolveDeviceId(req);
    const ipRec = await findOrCreateIp(ip);
    const devRec = deviceId ? await findOrCreateDevice(deviceId) : null;
    const session = await createSession(ipRec.id, devRec?.id, user.id, config.sessionExpireHours);
    setSessionCookie(res, session, new Date(Date.now() + config.sessionExpireHours * 3600 * 1000));
    if (deviceId) await bindDeviceToUser(deviceId, user.id, ip);
    const deviceToken = await createDeviceToken(user.id, deviceId, ip);

    await clearSetupToken();
    await audit('setup_complete', { user_id: user.id, ip, device_id: deviceId, detail: `admin ${name}` });
    console.log(`[Setup] Instance claimed by ${name} — the setup token is no longer valid.`);

    res.json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        display_name: user.display_name,
        role: user.role,
      },
      device_token: deviceToken,
      server_version: appVersion,
    });
  } catch (err) {
    if (err.code === '23505') {
      // Raced with another setup request; the first one won.
      return res.status(409).json({ error: 'This instance is already set up — sign in instead.' });
    }
    console.error('[Setup] error:', err);
    res.status(500).json({ error: 'Setup failed' });
  }
});

module.exports = router;

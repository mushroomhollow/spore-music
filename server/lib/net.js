// ─── Client address helpers ──────────────────────────────────────
// The app decides trusted devices, access codes and blacklists per client IP,
// so "which address is the client" has to be answerable without trusting
// whatever header a random client sends.
//
// config.trustedProxies lists the peers whose forwarding headers are believed
// (loopback and Cloudflare by default; "*" for a container stack where the only
// route in is the bundling proxy). Everyone else is identified by the socket
// address, so a direct client cannot claim to be somebody else.

function normalizeIp(raw) {
  let ip = String(raw || '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);      // IPv4-mapped IPv6
  if (ip === '::1') ip = '127.0.0.1';                  // loopback, one spelling
  const zone = ip.indexOf('%');                        // fe80::1%eth0
  if (zone !== -1) ip = ip.slice(0, zone);
  return ip;
}

function ipv4ToInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    value = (value << 8) + n;
  }
  return value >>> 0;
}

/** Does `ip` fall inside the plain address or CIDR block `entry`? */
function ipMatches(ip, entry) {
  const wanted = normalizeIp(entry);
  if (!wanted) return false;
  if (wanted === '*') return true;
  if (wanted === ip) return true;

  const slash = wanted.indexOf('/');
  if (slash === -1) return false;

  const base = ipv4ToInt(wanted.slice(0, slash));
  const client = ipv4ToInt(ip);
  const bits = Number(wanted.slice(slash + 1));
  if (base === null || client === null || !Number.isInteger(bits) || bits < 0 || bits > 32) {
    // Not an IPv4 block we can reason about (an IPv6 CIDR, say): require an
    // exact match rather than guessing.
    return false;
  }
  if (bits === 0) return true;
  const mask = (0xffffffff << (32 - bits)) >>> 0;
  return (base & mask) === (client & mask);
}

function isTrustedProxy(ip, trustedProxies) {
  const candidates = Array.isArray(trustedProxies) && trustedProxies.length > 0
    ? trustedProxies
    : ['127.0.0.1'];
  return candidates.some((entry) => ipMatches(ip, entry));
}

/**
 * The client's address for this request.
 * @param {object} req - Express request
 * @param {string[]} trustedProxies - config.trustedProxies
 * @returns {string} a clean IP string, or 'unknown'
 */
function resolveClientIp(req, trustedProxies) {
  const peer = normalizeIp(req.socket && req.socket.remoteAddress);

  if (peer && isTrustedProxy(peer, trustedProxies)) {
    const forwarded = req.headers['cf-connecting-ip'] || req.headers['x-real-ip']
      || (req.headers['x-forwarded-for'] || '').split(',')[0];
    const claimed = normalizeIp(forwarded);
    if (claimed) return claimed;
  }

  return peer || 'unknown';
}

module.exports = { normalizeIp, ipMatches, isTrustedProxy, resolveClientIp };

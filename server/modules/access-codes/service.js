// ─── Access Codes Service ─────────────────────────────────────────
// Business logic for generating, validating, and consuming access codes.
// Codes are stored as bcrypt hashes; the plain-text code is returned
// only at generation time.

const bcrypt = require('bcryptjs');
const pool = require('../../db/pool');

/**
 * Generate a human-readable 8-character access code (XXXX-XXXX format).
 * Uses a clean character set avoiding ambiguous characters (0/O, 1/I/L).
 * @returns {string} Plain-text code like 'ABCD-1234'
 */
function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 8; i++) {
    if (i === 4) code += '-';
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

/**
 * Validate an access code against the database.
 * Checks expiry, max uses, and active status.
 * @param {string} code - The plain-text access code to validate
 * @returns {object} { valid, matchedCode, error? }
 */
async function validateCode(code) {
  try {
    if (!code) {
      return { valid: false, error: 'Access code required' };
    }

    const result = await pool.query(
      `SELECT id, code_hash, max_uses, used_count, expires_at, is_active, target_user_id
       FROM access_codes WHERE is_active = true`
    );

    let matchedCode = null;
    for (const row of result.rows) {
      if (await bcrypt.compare(code.toUpperCase(), row.code_hash)) {
        matchedCode = row;
        break;
      }
    }

    if (!matchedCode) {
      return { valid: false, error: 'Invalid access code' };
    }

    // Check expiry
    if (Date.now() > new Date(matchedCode.expires_at).getTime()) {
      await pool.query('UPDATE access_codes SET is_active = false WHERE id = $1', [matchedCode.id]);
      return { valid: false, error: 'Code has expired' };
    }

    // Check max uses
    if (matchedCode.max_uses && matchedCode.used_count >= matchedCode.max_uses) {
      await pool.query('UPDATE access_codes SET is_active = false WHERE id = $1', [matchedCode.id]);
      return { valid: false, error: 'Code has been used too many times' };
    }

    return { valid: true, matchedCode };
  } catch (error) {
    console.error('[Access Codes] Validate error:', error);
    return { valid: false, error: 'Validation failed' };
  }
}

/**
 * Consume one use of an access code (increment used_count).
 * @param {string} codeId - The access_codes row UUID
 * @returns {boolean} Success
 */
async function consumeCode(codeId) {
  try {
    await pool.query(
      'UPDATE access_codes SET used_count = used_count + 1 WHERE id = $1',
      [codeId]
    );
    return true;
  } catch (error) {
    console.error('[Access Codes] Consume error:', error);
    return false;
  }
}

module.exports = {
  generateCode,
  validateCode,
  consumeCode,
};

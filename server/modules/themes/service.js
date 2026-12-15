// ─── Themes Service ──────────────────────────────────────────────
// Data access for user-created custom color themes.

const pool = require('../../db/pool');

const NEW_KEYS = ['dark', 'light', 'dark_accent1', 'light_accent1', 'dark_accent2', 'light_accent2', 'warn', 'danger'];

const DEFAULT_COLORS = {
  dark: '#066176',
  light: '#fbfedf',
  dark_accent1: '#099396',
  light_accent1: '#ead4ab',
  dark_accent2: '#93d2bd',
  light_accent2: '#d4c9a8',
  warn: '#f3702a',
  danger: '#e04237',
};

// Legacy color key → new key mapping for migration
const LEGACY_MAP = {
  navy: 'dark',
  white: 'light',
  teal: 'dark_accent1',
  cream: 'light_accent1',
  mint: 'dark_accent2',
  orange: 'warn',
  red: 'danger',
};

/**
 * Normalize colors object from legacy format (navy/white/teal/...) to new format
 */
function normalizeColors(colors) {
  if (!colors) return { ...DEFAULT_COLORS };
  // Already new format
  if (colors.dark) return { ...DEFAULT_COLORS, ...colors };
  // Migrate from legacy format
  const normalized = {};
  for (const [oldKey, newKey] of Object.entries(LEGACY_MAP)) {
    normalized[newKey] = colors[oldKey] || DEFAULT_COLORS[newKey];
  }
  normalized.light_accent2 = colors.sand || DEFAULT_COLORS.light_accent2;
  return normalized;
}

const COLUMNS = 'id, user_id, name, dark_mode, colors, created_at, updated_at';

/**
 * Get all custom themes for a user.
 */
async function listThemes(userId) {
  const result = await pool.query(
    `SELECT ${COLUMNS} FROM custom_themes WHERE user_id = $1 ORDER BY updated_at DESC`,
    [userId]
  );
  // Migrate legacy colors on read
  for (const row of result.rows) {
    row.colors = normalizeColors(row.colors);
  }
  return result.rows;
}

/**
 * Get a single custom theme by ID.
 */
async function getTheme(id) {
  const result = await pool.query(
    `SELECT ${COLUMNS} FROM custom_themes WHERE id = $1`,
    [id]
  );
  if (result.rows[0]) {
    result.rows[0].colors = normalizeColors(result.rows[0].colors);
  }
  return result.rows[0] || null;
}

/**
 * Create a custom theme.
 */
async function createTheme(userId, name, colors, darkMode = false) {
  const sanitized = {};
  for (const key of NEW_KEYS) {
    sanitized[key] = colors?.[key] || DEFAULT_COLORS[key];
  }
  const result = await pool.query(
    `INSERT INTO custom_themes (user_id, name, dark_mode, colors) VALUES ($1, $2, $3, $4)
     RETURNING ${COLUMNS}`,
    [userId, name, darkMode, JSON.stringify(sanitized)]
  );
  return result.rows[0];
}

/**
 * Update a custom theme.
 */
async function updateTheme(id, name, colors, darkMode) {
  const sets = [];
  const vals = [];
  let idx = 1;

  if (name !== undefined) {
    sets.push(`name = $${idx++}`);
    vals.push(name);
  }
  if (darkMode !== undefined) {
    sets.push(`dark_mode = $${idx++}`);
    vals.push(darkMode);
  }
  if (colors !== undefined) {
    const sanitized = {};
    for (const key of NEW_KEYS) {
      sanitized[key] = colors[key] || DEFAULT_COLORS[key];
    }
    sets.push(`colors = $${idx++}`);
    vals.push(JSON.stringify(sanitized));
  }

  if (sets.length === 0) return getTheme(id);

  sets.push('updated_at = NOW()');
  vals.push(id);

  const result = await pool.query(
    `UPDATE custom_themes SET ${sets.join(', ')} WHERE id = $${idx} RETURNING ${COLUMNS}`,
    vals
  );
  if (result.rows[0]) {
    result.rows[0].colors = normalizeColors(result.rows[0].colors);
  }
  return result.rows[0] || null;
}

/**
 * Delete a custom theme.
 */
async function deleteTheme(id) {
  const result = await pool.query('DELETE FROM custom_themes WHERE id = $1 RETURNING id', [id]);
  return result.rows[0] || null;
}

module.exports = {
  listThemes,
  getTheme,
  createTheme,
  updateTheme,
  deleteTheme,
  DEFAULT_COLORS,
  NEW_KEYS,
};

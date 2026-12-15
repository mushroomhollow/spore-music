/**
 * Theme-aware color utilities.
 * Returns colors from the active theme (retro or dark) instead of hardcoded values.
 */

const RETRO_PALETTE = {
  mint: '#93d2bd',
  navy: '#066176',
  teal: '#099396',
  orange: '#f3702a',
  cream: '#ead4ab',
  white: '#fbfedf',
  red: '#e04237',
};

const DARK_PALETTE = {
  mint: '#5a9e8a',
  navy: '#0f172a',
  teal: '#2dd4bf',
  orange: '#f3702a',
  cream: '#1e293b',
  white: '#020617',
  red: '#ef4444',
};

function isDarkTheme() {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('theme-dark');
}

/** Get the full palette for the active theme. */
export function getPalette() {
  return isDarkTheme() ? DARK_PALETTE : RETRO_PALETTE;
}

/** Get a specific color value from the active theme. */
export function themeColor(name) {
  return getPalette()[name] || '#066176';
}

/** Tile colors for artist/album/playlist cards, per theme. */
export function getTilePalette() {
  return isDarkTheme()
    ? ['#1a1a2e', '#16213e', '#0f3460']
    : ['#066176', '#099396', '#93d2bd'];
}

/** Get a deterministic tile color based on an ID, using the theme's tile palette. */
export function getTileColor(id) {
  const palette = getTilePalette();
  let hash = 0;
  const str = String(id);
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) - hash) + str.charCodeAt(i);
    hash |= 0;
  }
  return palette[Math.abs(hash) % palette.length];
}

/** Default fallback background color for cover placeholders. */
export function coverFallback() {
  return isDarkTheme() ? '#1e293b' : '#066176';
}

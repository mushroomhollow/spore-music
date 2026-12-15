// Visualizer presets and per-preset settings.
//
// Each preset declares its own sliders (min/max/step) next to its defaults, so
// the toolbar, the saved preferences and the renderer all read from one place.
// Preferences are stored in localStorage (same pattern as the volume), one
// config block per preset, so switching back and forth restores what the user
// last set for that visualizer.

export const PRESETS = [
  {
    id: 'off',
    label: 'Off',
    defaults: {},
    settings: [],
  },
  {
    id: 'bars',
    label: 'Bars',
    defaults: { bars: 72, smoothing: 0.75, gain: 1 },
    settings: [
      { key: 'bars', label: 'Bars', min: 16, max: 160, step: 1 },
      { key: 'smoothing', label: 'Smoothing', min: 0, max: 0.95, step: 0.05 },
      { key: 'gain', label: 'Gain', min: 0.3, max: 2.5, step: 0.1 },
    ],
  },
  {
    id: 'wave',
    label: 'Wave',
    defaults: { thickness: 2, gain: 1, glow: 10 },
    settings: [
      { key: 'thickness', label: 'Thickness', min: 1, max: 6, step: 0.5 },
      { key: 'gain', label: 'Gain', min: 0.3, max: 3, step: 0.1 },
      { key: 'glow', label: 'Glow', min: 0, max: 24, step: 1 },
    ],
  },
  {
    id: 'radial',
    label: 'Radial',
    defaults: { spokes: 64, inner: 0.22, spin: 0.35, gain: 1 },
    settings: [
      { key: 'spokes', label: 'Spokes', min: 16, max: 180, step: 1 },
      { key: 'inner', label: 'Center', min: 0.05, max: 0.6, step: 0.01 },
      { key: 'spin', label: 'Spin', min: 0, max: 2, step: 0.05 },
      { key: 'gain', label: 'Gain', min: 0.3, max: 2.5, step: 0.1 },
    ],
  },
  {
    id: 'tunnel',
    label: 'Tunnel',
    defaults: { rings: 22, wobble: 0.5, spin: 0.8, hue: 1 },
    settings: [
      { key: 'rings', label: 'Rings', min: 6, max: 44, step: 1 },
      { key: 'wobble', label: 'Wobble', min: 0, max: 1, step: 0.05 },
      { key: 'spin', label: 'Spin', min: 0.1, max: 2.5, step: 0.05 },
      { key: 'hue', label: 'Hue Cycle', min: 0, max: 3, step: 0.05 },
    ],
  },
  {
    id: 'warp',
    label: 'Warp',
    defaults: { stars: 220, speed: 1, hue: 1, trails: 0.18 },
    settings: [
      { key: 'stars', label: 'Stars', min: 60, max: 500, step: 10 },
      { key: 'speed', label: 'Speed', min: 0.2, max: 3, step: 0.05 },
      { key: 'hue', label: 'Hue Cycle', min: 0, max: 3, step: 0.05 },
      { key: 'trails', label: 'Trails', min: 0.03, max: 0.5, step: 0.01 },
    ],
  },
];

export const STORAGE_KEY = 'spore_music_visualizer';

const fallbackConfigs = () =>
  Object.fromEntries(PRESETS.map((p) => [p.id, { ...p.defaults }]));

/** Read saved preferences, filling in any missing preset/config keys. */
export function loadPrefs() {
  const base = { type: PRESETS[0].id, configs: fallbackConfigs() };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw);
    const type = PRESETS.some((p) => p.id === saved?.type) ? saved.type : base.type;
    const configs = fallbackConfigs();
    for (const p of PRESETS) {
      const savedCfg = saved?.configs?.[p.id];
      if (savedCfg && typeof savedCfg === 'object') {
        for (const [k, v] of Object.entries(savedCfg)) {
          if (k in p.defaults && Number.isFinite(v)) configs[p.id][k] = v;
        }
      }
    }
    return { type, configs };
  } catch {
    return base;
  }
}

/** Persist preferences. Called on every type switch and slider move. */
export function savePrefs(prefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch { /* storage full or blocked — visualizer still works */ }
}

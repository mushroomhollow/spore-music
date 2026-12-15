import { useState, useEffect } from 'react';
import { Music, Plus, Pencil, Trash2, X, Check, Sun, Moon } from 'lucide-react';
import { fetchPreferences, updatePreferences } from './api';
import { fetchThemes, createTheme, updateTheme, deleteTheme } from '../../api/themes';

const COLOR_DEFS = [
  { key: 'dark', label: 'Dark', desc: 'Text, headers' },
  { key: 'light', label: 'Light', desc: 'Page background' },
  { key: 'dark_accent1', label: 'Dark Accent 1', desc: 'Buttons, links' },
  { key: 'light_accent1', label: 'Light Accent 1', desc: 'Card backgrounds' },
  { key: 'dark_accent2', label: 'Dark Accent 2', desc: 'Subtle accents' },
  { key: 'light_accent2', label: 'Light Accent 2', desc: 'Subtle backgrounds' },
  { key: 'warn', label: 'Warn', desc: 'Warnings' },
  { key: 'danger', label: 'Danger', desc: 'Errors, delete' },
];

const DEFAULT_THEMES = [
  { value: 'retro', label: 'Retro 70s' },
  { value: 'dark', label: 'Dark Mode' },
];

function ColorPicker({ color, onChange, label, desc }) {
  return (
    <label className="flex items-center gap-3 py-2 border-b border-accent2/20 last:border-0">
      <div className="relative">
        <input
          type="color"
          value={color}
          onChange={e => onChange(e.target.value)}
          className="w-9 h-9 rounded-lg cursor-pointer border-2 border-accent2/40 bg-transparent [&::-webkit-color-swatch-wrapper]:p-0 [&::-webkit-color-swatch]:rounded-md [&::-webkit-color-swatch]:border-none"
        />
      </div>
      <div className="flex-1 min-w-0">
        <span className="text-sm font-semibold text-dark">{label}</span>
        <span className="text-xs text-accent1/60 block">{desc}</span>
      </div>
      <span className="text-xs font-mono text-accent1/50 w-20 text-right">{color}</span>
    </label>
  );
}

function ThemeEditorModal({ theme, onSave, onClose }) {
  const [name, setName] = useState(theme?.name || '');
  const [darkMode, setDarkMode] = useState(theme?.dark_mode || false);
  const [colors, setColors] = useState(theme?.colors || {
    dark: '#066176', light: '#fbfedf', dark_accent1: '#099396',
    light_accent1: '#ead4ab', dark_accent2: '#93d2bd',
    light_accent2: '#d4c9a8', warn: '#f3702a', danger: '#e04237',
  });
  const [saving, setSaving] = useState(false);

  const setColor = (key, val) => setColors(prev => ({ ...prev, [key]: val }));

  const handleSave = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    try {
      await onSave(name.trim(), colors, darkMode);
    } catch {} finally {
      setSaving(false);
    }
  };

  return (
    <div className="sm-modal-overlay p-4" onClick={onClose}>
      <div className="sm-modal-card-lg" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-accent2/30 shrink-0">
          <h3 className="sm-heading">
            {theme ? 'Edit Theme' : 'Create Custom Theme'}
          </h3>
          <button onClick={onClose} className="p-1 rounded-lg text-accent1/50 hover:text-danger transition-colors">
            <X size={20} />
          </button>
        </div>

        {/* Name */}
        <div className="px-6 pt-4 pb-2 shrink-0">
          <label className="text-sm font-semibold text-dark mb-1 block">Theme Name</label>
          <input
            type="text"
            value={name}
            onChange={e => setName(e.target.value)}
            placeholder="My Theme"
            className="w-full px-3 py-2 rounded-xl bg-light text-dark border-2 border-accent2 focus:border-accent1 focus:outline-none transition-colors text-sm"
            autoFocus
            onKeyDown={e => e.key === 'Enter' && handleSave()}
          />
        </div>

        {/* Dark mode toggle */}
        <div className="px-6 py-3 shrink-0">
          <button
            type="button"
            onClick={() => setDarkMode(!darkMode)}
            className={`flex items-center gap-3 w-full px-4 py-3 rounded-xl border-2 transition-all text-left ${
              darkMode
                ? 'border-accent1 bg-dark text-surface1'
                : 'border-accent2/50 bg-light text-dark'
            }`}
          >
            {darkMode ? <Moon size={18} /> : <Sun size={18} />}
            <div className="flex-1">
              <span className="text-sm font-bold block">{darkMode ? 'Dark Mode' : 'Light Mode'}</span>
              <span className="text-xs opacity-60">
                {darkMode
                  ? 'Light colors become text, dark colors become backgrounds'
                  : 'Dark colors become text, light colors become backgrounds'
                }
              </span>
            </div>
          </button>
        </div>

        {/* Color pickers */}
        <div className="flex-1 overflow-y-auto px-6 py-3">
          {COLOR_DEFS.map(def => (
            <ColorPicker
              key={def.key}
              color={colors[def.key] || '#000000'}
              onChange={v => setColor(def.key, v)}
              label={def.label}
              desc={def.desc}
            />
          ))}
        </div>

        {/* Actions */}
        <div className="flex gap-2 px-6 pt-3 pb-5 border-t border-accent2/30 shrink-0">
          <button
            onClick={onClose}
            className="flex-1 py-2 rounded-xl border-2 border-accent2 text-accent1 font-semibold text-sm hover:bg-accent2/20 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving || !name.trim()}
            className="flex-1 py-2 rounded-xl bg-accent1 text-light font-bold text-sm hover:bg-dark transition-colors disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            {saving ? 'Saving...' : <><Check size={16} /> {theme ? 'Save' : 'Create'}</>}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PreferencesPanel() {
  const [prefs, setPrefs] = useState({ theme: 'retro' });
  const [customThemes, setCustomThemes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showEditor, setShowEditor] = useState(false);
  const [editingTheme, setEditingTheme] = useState(null);

  useEffect(() => {
    (async () => {
      try {
        const [p, themes] = await Promise.all([
          fetchPreferences(),
          fetchThemes().catch(() => []),
        ]);
        if (p) setPrefs(p);
        setCustomThemes(themes || []);
      } catch {} finally {
        setLoading(false);
      }
    })();
  }, []);

  const refreshThemes = async () => {
    try {
      const themes = await fetchThemes();
      setCustomThemes(themes || []);
    } catch {}
  };

  const handleThemeChange = async (theme) => {
    setPrefs(prev => ({ ...prev, theme }));
    setSaving(true);
    try {
      await updatePreferences({ theme });
      window.dispatchEvent(new CustomEvent('preference-change', { detail: { theme } }));
    } catch {} finally {
      setSaving(false);
    }
  };

  const handleCreateTheme = async (name, colors, darkMode) => {
    const t = await createTheme(name, colors, darkMode);
    await refreshThemes();
    setShowEditor(false);
    await handleThemeChange(t.id);
  };

  const handleEditTheme = async (name, colors, darkMode) => {
    await updateTheme(editingTheme.id, name, colors, darkMode);
    await refreshThemes();
    setEditingTheme(null);
    setShowEditor(false);
    if (prefs.theme === editingTheme.id) {
      window.dispatchEvent(new CustomEvent('preference-change', { detail: { theme: editingTheme.id } }));
    }
  };

  const handleDeleteTheme = async (t) => {
    if (!confirm(`Delete theme "${t.name}"?`)) return;
    try {
      await deleteTheme(t.id);
      await refreshThemes();
      if (prefs.theme === t.id) {
        await handleThemeChange('retro');
      }
    } catch {}
  };

  const openEditor = (theme = null) => {
    setEditingTheme(theme);
    setShowEditor(true);
  };

  if (loading) {
    return <div className="p-6 text-accent1 text-sm">Loading preferences...</div>;
  }

  return (
    <div className="p-6 space-y-8">
      {/* ── Theme Selection ── */}
      <div>
        <h3 className="text-lg font-bold text-dark flex items-center gap-2 mb-1">
          <Music size={20} className="text-accent1" />
          Theme
        </h3>
        <p className="text-sm text-accent1 mb-4">
          Choose your preferred visual theme or create a custom one.
        </p>

        {/* Default themes */}
        <div className="grid grid-cols-2 gap-3 mb-4">
          {DEFAULT_THEMES.map(t => (
            <button
              key={t.value}
              onClick={() => handleThemeChange(t.value)}
              className={`p-4 rounded-xl border-2 transition-all text-left ${
                prefs.theme === t.value
                  ? 'border-accent1 bg-accent1/10 ring-1 ring-accent1/30'
                  : 'border-accent2/40 bg-surface1 hover:border-accent2'
              }`}
            >
              <div className="flex gap-1 mb-2 flex-wrap">
                {['navy', 'teal', 'mint', 'cream', 'white', 'orange', 'red'].map(k => (
                  <div key={k} className="w-3.5 h-3.5 rounded-full border border-white/20"
                       style={{ backgroundColor: k === 'navy' ? '#066176' : k === 'teal' ? '#099396' : k === 'mint' ? '#93d2bd' : k === 'cream' ? '#ead4ab' : k === 'white' ? '#fbfedf' : k === 'orange' ? '#f3702a' : '#e04237' }} />
                ))}
              </div>
              <span className={`text-sm font-semibold ${prefs.theme === t.value ? 'text-dark' : 'text-accent1'}`}>
                {t.label}
              </span>
              {saving && prefs.theme === t.value && (
                <span className="text-xs text-accent2 ml-2">saving...</span>
              )}
            </button>
          ))}
        </div>

        {/* Custom themes */}
        {customThemes.length > 0 && (
          <div className="mb-4">
            <h4 className="text-xs font-bold uppercase tracking-wider text-accent1/60 mb-2">Custom Themes</h4>
            <div className="grid grid-cols-2 gap-3">
              {customThemes.map(t => (
                <div key={t.id} className="group relative">
                  <button
                    onClick={() => handleThemeChange(t.id)}
                    className={`w-full p-4 rounded-xl border-2 transition-all text-left ${
                      prefs.theme === t.id
                        ? 'border-accent1 bg-accent1/10 ring-1 ring-accent1/30'
                        : 'border-accent2/40 bg-surface1 hover:border-accent2'
                    }`}
                  >
                    <div className="flex gap-1 mb-2 flex-wrap">
                      {['dark', 'dark_accent1', 'dark_accent2', 'light_accent2', 'light_accent1', 'light', 'warn', 'danger'].map(k => (
                        <div key={k} className="w-3.5 h-3.5 rounded-full border border-white/20" style={{ backgroundColor: t.colors?.[k] || '#000' }} />
                      ))}
                    </div>
                    <span className={`text-sm font-semibold ${prefs.theme === t.id ? 'text-dark' : 'text-accent1'}`}>
                      {t.name}
                    </span>
                    {t.dark_mode && (
                      <span className="text-[10px] ml-1.5 text-accent1/50">&#9790;</span>
                    )}
                  </button>
                  <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={e => { e.stopPropagation(); openEditor(t); }}
                      className="sm-icon-btn text-accent1/50 hover:text-accent1 hover:bg-accent1/10"
                      title="Edit theme"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      onClick={e => { e.stopPropagation(); handleDeleteTheme(t); }}
                      className="sm-icon-btn text-danger/50 hover:text-danger hover:bg-danger/10"
                      title="Delete theme"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Create button */}
        <button
          onClick={() => openEditor()}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl border-2 border-dashed border-accent2/50 text-accent1 font-semibold text-sm hover:bg-accent1/5 hover:border-accent1/50 transition-colors w-full justify-center"
        >
          <Plus size={18} />
          Create Custom Theme
        </button>
      </div>

      {/* ── Theme Editor Modal ── */}
      {showEditor && (
        <ThemeEditorModal
          theme={editingTheme}
          onSave={editingTheme ? handleEditTheme : handleCreateTheme}
          onClose={() => { setShowEditor(false); setEditingTheme(null); }}
        />
      )}
    </div>
  );
}

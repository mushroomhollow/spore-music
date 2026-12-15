import { useState, useEffect, useRef, useCallback } from 'react';
import { Loader2, Check, AlertCircle } from 'lucide-react';
import { fetchGlobalSettings, updateGlobalSettings } from './api';
import { startScan, cancelScan } from '../library/api';
import useScanStatus from '../library/useScanStatus';
import ScanActivity from '../library/ScanActivity';

// Admin-only library settings. Each library is one self-contained box: its
// folder, its scan options and its Scan button all together, so everything
// about that library lives in one place.
//
// Every input saves itself — there is no Save button. Checkboxes save
// immediately; text and number fields are debounced so a path being typed is
// not written on each keystroke.

const LIBRARIES = [
  { id: 'music', label: 'Music', source: 'Deezer', pathKey: 'default_music_path', placeholder: '/path/to/your/music' },
  { id: 'audiobooks', label: 'Audiobooks', source: 'Audible', pathKey: 'audiobook_path', placeholder: '/path/to/your/audiobooks' },
  { id: 'podcasts', label: 'Podcasts', source: 'Audible', pathKey: 'podcast_path', placeholder: '/path/to/your/podcasts' },
];

const TOGGLE_HELP = {
  auto_lookup_links: 'When on, the scan searches Deezer / Audible for entities that have no external link yet and saves a confident match. Off = the scan only uses links that already exist.',
  override_metadata: 'When on, metadata fetched from those links replaces what is stored, and a cover image found there replaces the artwork already in the folder. Off = files and existing cover art are never modified; a cover image already in the folder is used as it is.',
  scan_new_files_only: 'When on, the scan only adds files that are not already in the library: existing tracks are not read, existing artists and albums are not refreshed, and no records are removed. Off = full rescan, which re-reads every file and drops records whose files are gone.',
};

const SAVE_DEBOUNCE_MS = 700;

export default function LibraryPanel() {
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saveState, setSaveState] = useState('idle'); // idle | saving | saved | error
  const [error, setError] = useState(null);
  const [starting, setStarting] = useState(null);

  const pending = useRef({});
  const timer = useRef(null);
  const savedTimer = useRef(null);

  const { statuses, refresh } = useScanStatus();

  useEffect(() => {
    (async () => {
      try {
        setSettings(await fetchGlobalSettings());
      } catch (e) {
        setError(e.response?.data?.error || e.message);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  /** Write whatever has queued up. */
  const flush = useCallback(async () => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    const payload = pending.current;
    pending.current = {};
    if (Object.keys(payload).length === 0) return;

    setSaveState('saving');
    setError(null);
    try {
      await updateGlobalSettings(payload);
      setSaveState('saved');
      if (savedTimer.current) clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setSaveState('idle'), 2000);
    } catch (e) {
      setSaveState('error');
      setError(e.response?.data?.error || e.message);
      // Put the inputs back in sync with what is actually stored.
      try { setSettings(await fetchGlobalSettings()); } catch { /* ignore */ }
    }
  }, []);

  /**
   * Apply a change locally and queue it for saving.
   * @param {Object} patch - settings keys to write
   * @param {boolean} [immediate] - skip the debounce (checkboxes)
   */
  const change = useCallback((patch, immediate = false) => {
    setSettings((s) => ({ ...s, ...patch }));
    pending.current = { ...pending.current, ...patch };
    if (timer.current) clearTimeout(timer.current);
    if (immediate) flush();
    else timer.current = setTimeout(flush, SAVE_DEBOUNCE_MS);
  }, [flush]);

  // Never lose a debounced edit if the panel closes mid-typing.
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    const payload = pending.current;
    pending.current = {};
    if (Object.keys(payload).length) updateGlobalSettings(payload).catch(() => {});
  }, []);

  const handleStart = async (library) => {
    setStarting(library);
    try {
      await startScan(library);
      await refresh();
    } catch (e) {
      setError(e.response?.data?.error || e.message);
    } finally {
      setStarting(null);
    }
  };

  const handleCancel = async (library) => {
    try {
      await cancelScan(library);
      await refresh();
    } catch (e) {
      setError(e.response?.data?.error || e.message);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-accent1 text-sm">
        <Loader2 size={15} className="animate-spin" /> Loading library settings...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div>
          <h3 className="font-bold text-dark mb-1">Library</h3>
          <p className="text-xs text-accent1/70">
            Configure each library's folder and scan behaviour, and run its scan.
            Scans read the filesystem, add database records for the files they find,
            and remove records whose files are gone. They never move or delete files.
          </p>
        </div>
        <span className="ml-auto shrink-0 flex items-center gap-1.5 text-xs h-4 mt-1">
          {saveState === 'saving' && (
            <><Loader2 size={12} className="animate-spin text-accent1" />
              <span className="text-accent1">Saving…</span></>
          )}
          {saveState === 'saved' && (
            <><Check size={12} className="text-accent1" />
              <span className="text-accent1">Saved</span></>
          )}
          {saveState === 'error' && (
            <><AlertCircle size={12} className="text-danger" />
              <span className="text-danger">Not saved</span></>
          )}
        </span>
      </div>

      {error && (
        <div className="text-sm text-danger bg-danger/10 rounded-lg px-3 py-2">{error}</div>
      )}

      {LIBRARIES.map((lib) => (
        <div key={lib.id} className="rounded-xl border-2 border-accent2/30 p-3 space-y-3">
          <div className="flex items-baseline gap-2">
            <h4 className="text-sm font-bold text-dark uppercase tracking-wider">{lib.label}</h4>
            <span className="text-[11px] text-accent1/60">{lib.source}</span>
          </div>

          <div>
            <label className="block text-sm font-semibold text-dark mb-1.5">
              {lib.label} Folder
            </label>
            <input
              type="text"
              value={settings[lib.pathKey] || ''}
              onChange={(e) => change({ [lib.pathKey]: e.target.value })}
              placeholder={lib.placeholder}
              className="w-full sm-input px-3 py-2 text-sm"
            />
          </div>

          {lib.id === 'music' && (
            <div>
              <label className="block text-sm font-semibold text-dark mb-1.5">Scan Batch Size</label>
              <input
                type="number"
                min={1}
                max={500}
                value={settings.scan_batch_size ?? 50}
                onChange={(e) => change({ scan_batch_size: e.target.value })}
                className="w-full sm-input px-3 py-2 text-sm"
              />
              <p className="text-xs text-accent1/60 mt-1">
                Files processed between progress saves.
              </p>
            </div>
          )}

          {lib.id === 'music' && (
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={!!settings.music_scan_new_files_only}
                onChange={(e) => change({ music_scan_new_files_only: e.target.checked }, true)}
                className="mt-0.5 h-4 w-4 accent-accent1"
              />
              <span>
                <span className="text-sm font-semibold text-dark block">Import new files only</span>
                <span className="text-xs text-accent1/70 block mt-0.5">{TOGGLE_HELP.scan_new_files_only}</span>
              </span>
            </label>
          )}

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={!!settings[`${lib.id}_auto_lookup_links`]}
              onChange={(e) => change({ [`${lib.id}_auto_lookup_links`]: e.target.checked }, true)}
              className="mt-0.5 h-4 w-4 accent-accent1"
            />
            <span>
              <span className="text-sm font-semibold text-dark block">Auto-lookup missing external links</span>
              <span className="text-xs text-accent1/70 block mt-0.5">{TOGGLE_HELP.auto_lookup_links}</span>
            </span>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={!!settings[`${lib.id}_override_metadata`]}
              onChange={(e) => change({ [`${lib.id}_override_metadata`]: e.target.checked }, true)}
              className="mt-0.5 h-4 w-4 accent-accent1"
            />
            <span>
              <span className="text-sm font-semibold text-dark block">Override metadata and cover art</span>
              <span className="text-xs text-accent1/70 block mt-0.5">{TOGGLE_HELP.override_metadata}</span>
            </span>
          </label>

          <ScanActivity
            library={lib.id}
            job={statuses && statuses[lib.id]}
            onStart={handleStart}
            onCancel={handleCancel}
            starting={starting}
          />
        </div>
      ))}
    </div>
  );
}
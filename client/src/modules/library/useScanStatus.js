import { useState, useEffect, useRef, useCallback } from 'react';
import { getScanStatuses } from './api';

const POLL_MS = 3000;

/**
 * Poll the three library scans. Returns { statuses, refresh }.
 * Polls continuously while any scan is queued/running, then stops.
 * jobs run server-side — this is only a viewer.
 */
export default function useScanStatus() {
  const [statuses, setStatuses] = useState(null);
  const timer = useRef(null);

  const load = useCallback(async () => {
    try {
      const s = await getScanStatuses();
      setStatuses(s);
      const anyRunning = Object.values(s || {}).some(
        (j) => j && (j.status === 'running' || j.status === 'queued')
      );
      if (anyRunning && !timer.current) {
        timer.current = setInterval(load, POLL_MS);
      } else if (!anyRunning && timer.current) {
        clearInterval(timer.current);
        timer.current = null;
      }
    } catch { /* ignore transient errors */ }
  }, []);

  useEffect(() => {
    load();
    return () => {
      if (timer.current) { clearInterval(timer.current); timer.current = null; }
    };
  }, [load]);

  return { statuses, refresh: load };
}
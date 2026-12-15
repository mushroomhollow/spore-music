import { useEffect } from 'react';

/**
 * Shared confirmation modal for destructive actions.
 *
 * Closes on: Cancel button, Escape key, or clicking the overlay outside the
 * card. Confirms on: Delete button or Enter key. All keyboard handling is
 * window-level so it works regardless of which element has focus; key events
 * originating on a button are skipped — a focused button already fires its
 * own click on Enter, and handling it here too would double-trigger the
 * destructive action.
 *
 * @param {Object} props
 * @param {string} props.title - e.g. "Delete Artist"
 * @param {ReactNode} props.message - Body text (may contain <strong> etc.)
 * @param {string} [props.confirmLabel='Delete'] - Confirm button label
 * @param {boolean} [props.busy=false] - Disables buttons while a request is in flight
 * @param {Function} props.onConfirm - Runs the destructive action
 * @param {Function} props.onCancel - Closes without acting
 */
export default function ConfirmDeleteModal({
  title,
  message,
  confirmLabel = 'Delete',
  busy = false,
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    const handler = (e) => {
      if (busy) return;
      if (e.key === 'Enter') {
        // If focus is on one of the modal's OWN buttons, its native
        // Enter-click already fires the click — skip to avoid double-firing.
        // Anywhere else (body, or the trigger button behind the overlay,
        // which keeps focus after opening the modal) confirm here, and
        // preventDefault so the trigger's native click can't re-open it.
        if (e.target?.closest?.('.sm-modal-card') && e.target.closest('button')) return;
        e.preventDefault();
        onConfirm();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [busy, onConfirm, onCancel]);

  return (
    <div className="sm-modal-overlay" onClick={() => { if (!busy) onCancel(); }}>
      <div className="sm-modal-card" onClick={e => e.stopPropagation()}>
        <h3 className="sm-heading mb-2">{title}</h3>
        <p className="text-sm text-accent1 mb-4">{message}</p>
        <div className="flex gap-2 justify-end">
          <button onClick={onCancel} className="sm-btn-secondary" disabled={busy}>
            Cancel
          </button>
          <button onClick={onConfirm} className="sm-btn-danger" disabled={busy}>
            {busy ? 'Deleting...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

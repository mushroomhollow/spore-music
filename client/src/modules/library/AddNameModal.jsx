import { useState } from 'react';

/**
 * Shared modal for adding a named entity (artist, podcast, etc.).
 * Owns its input state; calls onSubmit(name) when confirmed.
 * The caller is responsible for closing (onClose) on success and
 * for surfacing errors (e.g. alert) — onSubmit should not reject.
 *
 * @param {Object} props
 * @param {string} props.title - Modal heading, e.g. "Add Artist"
 * @param {ReactNode} [props.description] - Optional context line under the heading
 * @param {string} props.placeholder - Input placeholder, e.g. "Artist name"
 * @param {string} [props.submitLabel='Add'] - Confirm button label
 * @param {string} [props.busyLabel='Adding...'] - Confirm label while busy
 * @param {boolean} [props.busy=false] - Disables input + submit while a request is in flight
 * @param {Function} props.onSubmit - (name) => Promise; called with the trimmed name
 * @param {Function} props.onClose - Closes the modal (cancel / after success)
 */
export default function AddNameModal({
  title,
  description,
  placeholder,
  submitLabel = 'Add',
  busyLabel = 'Adding...',
  busy = false,
  onSubmit,
  onClose,
}) {
  const [name, setName] = useState('');

  const handleSubmit = async () => {
    if (!name.trim() || busy) return;
    await onSubmit(name.trim());
  };

  return (
    <div className="sm-modal-overlay">
      <div className="sm-modal-card">
        <h3 className="sm-heading mb-2">{title}</h3>
        {description && <p className="text-sm text-accent1 mb-3">{description}</p>}
        <input
          type="text"
          value={name}
          onChange={e => setName(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); if (e.key === 'Escape') onClose(); }}
          placeholder={placeholder}
          className="sm-input mb-4"
          autoFocus
        />
        <div className="flex gap-2 justify-end">
          <button onClick={onClose} className="sm-btn-secondary" disabled={busy}>
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={busy || !name.trim()}
            className="sm-btn-primary"
          >
            {busy ? busyLabel : submitLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

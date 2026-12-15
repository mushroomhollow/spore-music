import { useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { addTrackToPlaylist } from '../../api/playlists';

/**
 * Reusable modal for adding a track to a playlist.
 *
 * Props:
 *  - trackId: string            — ID of the track to add
 *  - playlists: array           — list of user's playlists [{id, name}]
 *  - onClose: fn                — called when modal is dismissed
 *  - refreshPlaylists: fn       — called after creating a new playlist
 *  - open: boolean              — controls visibility
 */
export default function PlaylistPickerModal({ trackId, playlists, onClose, refreshPlaylists, open }) {
  const [selectedPlaylistId, setSelectedPlaylistId] = useState('');
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);
  const [showCreateInput, setShowCreateInput] = useState(false);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [creatingNew, setCreatingNew] = useState(false);

  const handleAdd = async () => {
    if (!selectedPlaylistId && !showCreateInput) return;

    if (showCreateInput && newPlaylistName.trim()) {
      setCreatingNew(true);
      try {
        const { createPlaylist } = await import('../../api/playlists');
        const data = await createPlaylist(newPlaylistName.trim());
        const newP = data.playlist || data;
        if (newP?.id) {
          await addTrackToPlaylist(newP.id, trackId);
          setAdded(true);
          setTimeout(() => { reset(); onClose?.(); }, 1000);
          refreshPlaylists?.();
        }
      } catch (err) {
        console.error('Failed:', err);
      } finally {
        setCreatingNew(false);
      }
      return;
    }

    if (!selectedPlaylistId) return;
    setAdding(true);
    try {
      await addTrackToPlaylist(selectedPlaylistId, trackId);
      setAdded(true);
      setTimeout(() => { reset(); onClose?.(); }, 1200);
    } catch (err) {
      console.error('Failed:', err);
    } finally {
      setAdding(false);
    }
  };

  const reset = () => {
    setSelectedPlaylistId('');
    setShowCreateInput(false);
    setNewPlaylistName('');
    setAdded(false);
    setAdding(false);
    setCreatingNew(false);
  };

  if (!open) return null;

  return (
    <div
      className="sm-modal-overlay"
      onClick={() => { if (!adding && !creatingNew) { reset(); onClose?.(); } }}
    >
      <div
        className="sm-modal-card-bordered"
        onClick={e => e.stopPropagation()}
      >
        <h3 className="text-lg font-bold text-dark mb-4">Add to Playlist</h3>

        {added ? (
          <div className="flex items-center justify-center gap-2 text-accent1 font-semibold py-4">
            <Check size={20} /> Added!
          </div>
        ) : (
          <>
            <div className="max-h-48 overflow-y-auto space-y-1 mb-4">
              {(!playlists || playlists.length === 0) && !showCreateInput && (
                <p className="text-accent1/50 text-sm text-center py-2">
                  No playlists yet. Create one below.
                </p>
              )}
              {playlists?.map(pl => (
                <label
                  key={pl.id}
                  className={`flex items-center gap-3 px-3 py-2 rounded-xl cursor-pointer transition-colors ${
                    selectedPlaylistId === pl.id
                      ? 'bg-accent1/20 text-dark font-semibold'
                      : 'hover:bg-accent2/20 text-accent1'
                  }`}
                >
                  <input
                    type="radio"
                    name="playlist"
                    value={pl.id}
                    checked={selectedPlaylistId === pl.id}
                    onChange={() => { setSelectedPlaylistId(pl.id); setShowCreateInput(false); }}
                    className="accent-accent1"
                  />
                  <span className="text-sm truncate">{pl.name}</span>
                </label>
              ))}
            </div>

            {!showCreateInput ? (
              <button
                onClick={() => { setShowCreateInput(true); setSelectedPlaylistId(''); }}
                className="w-full py-2 rounded-xl border-2 border-dashed border-accent2 text-accent1 text-sm font-semibold hover:bg-accent2/20 transition-colors mb-4"
              >
                + Create New
              </button>
            ) : (
              <div className="mb-4">
                <input
                  type="text"
                  value={newPlaylistName}
                  onChange={e => setNewPlaylistName(e.target.value)}
                  placeholder="New playlist name"
                  className="w-full px-4 py-2.5 rounded-xl bg-light text-dark border-2 border-accent2 focus:border-accent1 focus:outline-none transition-colors"
                  autoFocus
                  onKeyDown={e => e.key === 'Enter' && handleAdd()}
                />
              </div>
            )}

            <div className="flex gap-2">
              <button
                onClick={() => { reset(); onClose?.(); }}
                className="flex-1 py-2 rounded-xl border-2 border-accent2 text-accent1 font-semibold hover:bg-accent2/20 transition-colors text-sm"
                disabled={adding || creatingNew}
              >
                Cancel
              </button>
              <button
                onClick={handleAdd}
                disabled={
                  adding || creatingNew ||
                  (!selectedPlaylistId && (!showCreateInput || !newPlaylistName.trim()))
                }
                className="flex-1 py-2 rounded-xl bg-accent1 text-light font-bold hover:bg-dark transition-colors text-sm disabled:opacity-50"
              >
                {adding || creatingNew ? 'Adding...' : 'Add'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

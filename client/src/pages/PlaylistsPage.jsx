import { useState } from 'react';
import { Plus } from 'lucide-react';
import { createPlaylist, deletePlaylist, fetchPlaylist, trackPlaylistPlay } from '../api/playlists';
import MediaTile from '../modules/library/MediaTile';
import AddNameModal from '../modules/library/AddNameModal';
import ConfirmDeleteModal from '../modules/library/ConfirmDeleteModal';
import { usePlayer } from '../modules/player/PlayerContext';

export default function PlaylistsPage({ playlists, onNavigate, refreshPlaylists }) {
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const player = usePlayer();

  const handleCreate = async (name) => {
    if (!name.trim() || creating) return;
    setCreating(true);
    try {
      const data = await createPlaylist(name.trim());
      setShowCreate(false);
      refreshPlaylists?.();
      onNavigate('playlist', { playlistId: data.playlist?.id });
    } catch (err) {
      console.error('Failed to create playlist:', err);
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deletePlaylist(deleteTarget.id);
      setDeleteTarget(null);
      refreshPlaylists?.();
    } catch (err) {
      console.error('Failed to delete playlist:', err);
      setDeleteTarget(null);
    }
  };

  const handlePlay = async (item, e) => {
    e.stopPropagation();
    const data = await fetchPlaylist(item.id);
    const list = (data.tracks || data || []).filter(t => t.relative_path);
    if (list.length > 0) {
      player.play(list);
      trackPlaylistPlay(item.id).then(() => refreshPlaylists?.()).catch(() => {});
    }
  };

  return (
    <div className="sm-page">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-dark">Playlists</h1>
        <button
          onClick={() => setShowCreate(true)}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-accent1 text-light font-bold text-sm hover:bg-dark transition-colors shadow-md"
        >
          <Plus size={18} /> New
        </button>
      </div>

      {/* Playlist grid */}
      {(!playlists || playlists.length === 0) ? (
        <p className="text-accent1/50 text-sm text-center py-12">
          No playlists yet. Create one to get started.
        </p>
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3">
          {playlists.map(pl => (
            <MediaTile
              key={pl.id}
              item={{ type: 'playlist', id: pl.id, name: pl.name }}
              onNavigate={() => onNavigate('playlist', { playlistId: pl.id })}
              onPlay={handlePlay}
              largeLabel
              actions={[
                <button
                  key="delete"
                  onClick={e => { e.stopPropagation(); setDeleteTarget(pl); }}
                  className="p-3 rounded-lg bg-black/60 text-danger hover:text-danger hover:bg-black/80 transition-colors opacity-0 group-hover:opacity-100 text-xl leading-none"
                  title={`Delete "${pl.name}"`}
                >
                  ✕
                </button>,
              ]}
            />
          ))}
        </div>
      )}

      {/* Create Playlist Modal */}
      {showCreate && (
        <AddNameModal
          title="Create Playlist"
          placeholder="Playlist name"
          submitLabel="Create"
          busyLabel="Creating..."
          busy={creating}
          onSubmit={handleCreate}
          onClose={() => setShowCreate(false)}
        />
      )}

      {/* Delete Playlist Confirmation Modal */}
      {deleteTarget && (
        <ConfirmDeleteModal
          title="Delete Playlist"
          message={<>Permanently delete <strong>{deleteTarget.name}</strong>?
            This will remove the playlist and its track links.</>}
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}

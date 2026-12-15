import { useState, useEffect, useRef, useCallback } from 'react';
import {
  fetchPodcasts, deletePodcast,
} from '../api/podcasts';
import MediaTile from '../modules/library/MediaTile';
import ConfirmDeleteModal from '../modules/library/ConfirmDeleteModal';

export default function PodcastsPage({ user, onNavigate }) {
  const [podcasts, setPodcasts] = useState([]);
  const [podcastPage, setPodcastPage] = useState(0);
  const [hasMorePodcasts, setHasMorePodcasts] = useState(true);
  const [loadingPodcasts, setLoadingPodcasts] = useState(false);
  const [deletePodcastTarget, setDeletePodcastTarget] = useState(null);
  const [deletingPodcast, setDeletingPodcast] = useState(false);
  const sentinelRef = useRef(null);
  const isAdmin = user?.role === 'admin';

  const handleDeletePodcast = async () => {
    if (!deletePodcastTarget) return;
    setDeletingPodcast(true);
    try {
      await deletePodcast(deletePodcastTarget.id);
      setPodcasts(prev => prev.filter(p => p.id !== deletePodcastTarget.id));
      setDeletePodcastTarget(null);
    } catch (err) {
      console.error('Failed to delete podcast:', err);
      setDeletePodcastTarget(null);
    } finally {
      setDeletingPodcast(false);
    }
  };

  // ── Load podcasts with pagination ─────────────────────
  const loadPodcasts = useCallback(async (page) => {
    if (loadingPodcasts || !hasMorePodcasts) return;
    setLoadingPodcasts(true);
    try {
      const data = await fetchPodcasts({ limit: 50, offset: page * 50 });
      const list = data.podcasts || data || [];
      if (list.length < 50) setHasMorePodcasts(false);
      setPodcasts(prev => (page === 0 ? list : [...prev, ...list]));
      setPodcastPage(page);
    } catch {
      setHasMorePodcasts(false);
    } finally {
      setLoadingPodcasts(false);
    }
  }, [loadingPodcasts, hasMorePodcasts]);

  useEffect(() => {
    loadPodcasts(0);
  }, []);

  // ── Infinite scroll via IntersectionObserver ─────────
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && hasMorePodcasts && !loadingPodcasts) {
          loadPodcasts(podcastPage + 1);
        }
      },
      { rootMargin: '200px' }
    );

    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMorePodcasts, loadingPodcasts, podcastPage, loadPodcasts]);

  return (
    <div className="sm-page">
      <div className="mb-3">
        <h2 className="sm-heading">Podcasts</h2>
      </div>

      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3">
        {podcasts.map(podcast => (
          <MediaTile
            key={podcast.id}
            item={{ ...podcast, name: podcast.name, type: 'podcast' }}
            onNavigate={() => onNavigate('podcast', { podcastId: podcast.id })}
            largeLabel
            badge={podcast.episode_count > 0 && (
              <div
                className="absolute bottom-2 left-2 z-10 flex items-center gap-1 rounded-lg bg-black/60 px-1.5 py-1 text-warn leading-none"
                title={`${podcast.episode_count} episodes`}
              >
                <span className="text-[11px] font-bold">{podcast.episode_count}</span>
              </div>
            )}
            actions={isAdmin ? [
              <button
                key="delete"
                onClick={e => { e.stopPropagation(); setDeletePodcastTarget(podcast); }}
                className="p-3 rounded-lg bg-black/60 text-danger hover:text-danger hover:bg-black/80 transition-colors opacity-0 group-hover:opacity-100 text-xl leading-none"
                title="Delete podcast"
              >
                ✕*
              </button>,
            ] : []}
          />
        ))}
      </div>

      {/* Infinite scroll sentinel */}
      {hasMorePodcasts && (
        <div ref={sentinelRef} className="flex justify-center py-6">
          <div className="w-6 h-6 border-2 border-accent1 border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {/* ── Delete Podcast Confirmation Modal ── */}
      {deletePodcastTarget && (
        <ConfirmDeleteModal
          title="Delete Podcast"
          message={<>Permanently delete <strong>{deletePodcastTarget.name}</strong>? This will remove the podcast folder and any files on the server.</>}
          busy={deletingPodcast}
          onConfirm={handleDeletePodcast}
          onCancel={() => setDeletePodcastTarget(null)}
        />
      )}
    </div>
  );
}

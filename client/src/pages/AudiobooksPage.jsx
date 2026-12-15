import { useState, useEffect, useRef, useCallback } from 'react';
import {
  fetchAuthors, deleteAuthor, fetchRecentlyPlayed,
} from '../api/audiobooks';
import MediaTile from '../modules/library/MediaTile';
import ConfirmDeleteModal from '../modules/library/ConfirmDeleteModal';

import { formatDuration } from '../utils/formatDuration';

export default function AudiobooksPage({ onNavigate, user }) {
  const [recent, setRecent] = useState([]);
  const [authors, setAuthors] = useState([]);
  const [authorPage, setAuthorPage] = useState(0);
  const [hasMoreAuthors, setHasMoreAuthors] = useState(true);
  const [loadingAuthors, setLoadingAuthors] = useState(false);
  const [deleteAuthorTarget, setDeleteAuthorTarget] = useState(null);
  const [deletingAuthor, setDeletingAuthor] = useState(false);
  const sentinelRef = useRef(null);
  const isAdmin = user?.role === 'admin';

  const loadRecent = useCallback(() => {
    fetchRecentlyPlayed()
      .then(data => setRecent(data.books || []))
      .catch(() => {});
  }, []);

  useEffect(() => { loadRecent(); }, [loadRecent]);

  const handleDeleteAuthor = async () => {
    if (!deleteAuthorTarget) return;
    setDeletingAuthor(true);
    try {
      await deleteAuthor(deleteAuthorTarget.id);
      setAuthors(prev => prev.filter(a => a.id !== deleteAuthorTarget.id));
      setDeleteAuthorTarget(null);
    } catch (err) {
      console.error('Failed to delete author:', err);
      setDeleteAuthorTarget(null);
    } finally {
      setDeletingAuthor(false);
    }
  };

  const loadAuthors = useCallback(async (page) => {
    if (loadingAuthors || !hasMoreAuthors) return;
    setLoadingAuthors(true);
    try {
      const data = await fetchAuthors({ limit: 50, offset: page * 50 });
      const list = data.authors || [];
      if (list.length < 50) setHasMoreAuthors(false);
      setAuthors(prev => (page === 0 ? list : [...prev, ...list]));
      setAuthorPage(page);
    } catch {
      setHasMoreAuthors(false);
    } finally {
      setLoadingAuthors(false);
    }
  }, [loadingAuthors, hasMoreAuthors]);

  useEffect(() => {
    loadAuthors(0);
  }, []);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && hasMoreAuthors && !loadingAuthors) {
          loadAuthors(authorPage + 1);
        }
      },
      { rootMargin: '200px' }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMoreAuthors, loadingAuthors, authorPage, loadAuthors]);

  return (
    <div className="sm-page">
      <div className="mb-3">
        <h2 className="sm-heading">Audiobooks</h2>
      </div>

      {recent.length > 0 && (
        <>
          <h2 className="text-sm font-bold text-dark mb-3 uppercase tracking-wider">Recently Played</h2>
          <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3 mb-6">
            {recent.map(b => {
              const pct = b.progress?.duration_seconds
                ? Math.min(100, Math.round((b.progress.total_position_seconds / b.progress.duration_seconds) * 100))
                : 0;
              return (
                <MediaTile
                  key={b.id}
                  item={{ ...b, name: b.title, artist_name: b.author_name, type: 'book' }}
                  onNavigate={() => onNavigate('book', { bookId: b.id })}
                  bottomSub={
                    <span className="block">
                      <span className="block text-accent1/80 text-[11px] truncate">
                        {b.progress?.duration_seconds
                          ? `${formatDuration(b.progress.total_position_seconds)} / ${formatDuration(b.progress.duration_seconds)}`
                          : 'In progress'}
                      </span>
                      <span className="block mt-0.5 h-1 rounded-full bg-black/40 overflow-hidden">
                        <span className="block h-full bg-accent1 transition-all" style={{ width: `${pct}%` }} />
                      </span>
                    </span>
                  }
                />
              );
            })}
          </div>
        </>
      )}

      <h2 className="text-sm font-bold text-dark mb-3 uppercase tracking-wider">Authors</h2>
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3">
        {authors.map(author => (
          <MediaTile
                      key={author.id}
                      item={{ ...author, name: author.name, type: 'author' }}
                      onNavigate={() => onNavigate('author', { authorId: author.id })}
                      largeLabel
                      actions={isAdmin ? [
              <button
                key="delete"
                onClick={e => { e.stopPropagation(); setDeleteAuthorTarget(author); }}
                className="p-3 rounded-lg bg-black/60 text-danger hover:text-danger hover:bg-black/80 transition-colors opacity-0 group-hover:opacity-100 text-xl leading-none"
                title="Delete author"
              >
                ✕*
              </button>,
            ] : []}
          />
        ))}
      </div>

      {hasMoreAuthors && (
        <div ref={sentinelRef} className="flex justify-center py-6">
          <div className="w-6 h-6 border-2 border-accent1 border-t-transparent rounded-full animate-spin" />
        </div>
      )}

      {deleteAuthorTarget && (
        <ConfirmDeleteModal
          title="Delete Author"
          message={<>Permanently delete <strong>{deleteAuthorTarget.name}</strong>? This will remove all series, books, files, and data for this author.</>}
          busy={deletingAuthor}
          onConfirm={handleDeleteAuthor}
          onCancel={() => setDeleteAuthorTarget(null)}
        />
      )}
    </div>
  );
}
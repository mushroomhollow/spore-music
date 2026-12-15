import { useState, useEffect, useMemo, useCallback } from 'react';
import { Trash2 } from 'lucide-react';
import { fetchAuthor, deleteAuthor } from '../api/audiobooks';
import { getTileColor } from '../utils/theme';
import MediaTile from '../modules/library/MediaTile';
import ConfirmDeleteModal from '../modules/library/ConfirmDeleteModal';
import ExternalLinksEditor from '../modules/library/ExternalLinksEditor';
import ScanStatusLine from '../modules/library/ScanStatusLine';
import useScanStatus from '../modules/library/useScanStatus';

export default function AuthorDetailPage({ authorId, onNavigate, user }) {
  const [author, setAuthor] = useState(null);
  const [books, setBooks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [sortBy, setSortBy] = useState('year_desc'); // year_desc|year_asc|title_asc|title_desc
  const isAdmin = user?.role === 'admin';
  const { statuses } = useScanStatus();

  // Sort the author's books. Default: release date descending (books
  // without a year sink to the end); tie-break same years by title.
  const sortedBooks = useMemo(() => {
    const list = [...books];
    switch (sortBy) {
      case 'title_asc':
        return list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
      case 'title_desc':
        return list.sort((a, b) => (b.title || '').localeCompare(a.title || ''));
      case 'year_asc': // oldest first; yearless books sink to the end
        return list.sort((a, b) => {
          const ay = a.year ?? Infinity;
          const by = b.year ?? Infinity;
          return ay - by || (a.title || '').localeCompare(b.title || '');
        });
      default: // 'year_desc' — newest first; yearless books sink to the end
        return list.sort((a, b) => {
          const ay = a.year ?? -Infinity;
          const by = b.year ?? -Infinity;
          return by - ay || (a.title || '').localeCompare(b.title || '');
        });
    }
  }, [books, sortBy]);

  const renderBookGrid = (list) => (
    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3 mb-6">
      {list.map(b => (
        <MediaTile
          key={b.id}
          item={{ ...b, name: b.title, artist_name: author.name, type: 'book' }}
          onNavigate={() => onNavigate('book', { bookId: b.id })}
        />
      ))}
    </div>
  );


  const refresh = useCallback(() => {
    fetchAuthor(authorId)
      .then(data => {
        setAuthor(data.author || null);
        setBooks(data.books || []);
      })
      .catch(() => {});
  }, [authorId]);

  useEffect(() => {
    if (!authorId) return;
    setLoading(true);
    setError(null);

    fetchAuthor(authorId)
      .then(data => {
        setAuthor(data.author || null);
        setBooks(data.books || []);
      })
      .catch(err => {
        console.error('Failed to load author:', err);
        setError('Could not load author details.');
      })
      .finally(() => setLoading(false));
  }, [authorId]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteAuthor(deleteTarget.id);
      setDeleteTarget(null);
      onNavigate('audiobooks');
    } catch (err) {
      console.error('Failed to delete author:', err);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  if (loading) {
    return <div className="sm-loading">Loading author...</div>;
  }

  if (error || !author) {
    return (
      <div className="sm-error-state">
        <p className="text-danger text-sm">{error || 'Author not found.'}</p>
        <button onClick={() => onNavigate('audiobooks')} className="sm-btn-primary">
          Back
        </button>
      </div>
    );
  }

  return (
    <div className="sm-page">
      <div className="sm-breadcrumb">
        <button
          onClick={() => onNavigate('audiobooks')}
          className="text-accent1 hover:text-dark transition-colors"
        >
          Audiobooks
        </button>
        <span className="text-accent1/40">/</span>
        <span className="text-dark">{author.name}</span>
      </div>

      <ScanStatusLine library="audiobooks" dirPrefix={author.name} statuses={statuses} />

      <div className="flex-1 min-w-0">
        <div className="flex gap-6 mb-6">
          {author.has_cover_art ? (
            <div
              className="w-32 h-32 md:w-40 md:h-40 rounded-2xl shrink-0 bg-cover bg-center shadow-lg"
              style={{ backgroundImage: `url(/api/images/author/${author.id})` }}
            />
          ) : (
            <div
              className="w-32 h-32 md:w-40 md:h-40 rounded-2xl shrink-0 shadow-lg"
              style={{ backgroundColor: getTileColor(author.id) }}
            />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <h1 className="text-2xl font-bold text-dark truncate">{author.name}</h1>
              {isAdmin && (
                <button
                  onClick={() => setDeleteTarget(author)}
                  className="p-1.5 rounded-lg text-danger/60 hover:text-danger hover:bg-danger/10 transition-colors shrink-0"
                  title="Delete author"
                >
                  <Trash2 size={18} /><span className="ml-0.5 text-[10px] leading-none">*</span>
                </button>
              )}
            </div>
            <div className="text-accent1 text-xs">
              <span>
                {author.book_count} book{author.book_count !== 1 ? 's' : ''}
              </span>
            </div>
            <div className="mt-1 text-accent1 text-xs">
              <ExternalLinksEditor
                entityType="author"
                entityId={author.id}
                source="Audible"
                links={author.external_links || []}
                description="The Audible link is used to fetch this author's photo."
                canEdit={isAdmin}
                onChanged={refresh}
                placeholder="Paste Audible author URL"
              />
            </div>
          </div>
        </div>

        {books.length > 0 && (
          <>
            <div className="flex items-center justify-between gap-3 mb-3">
              <h2 className="text-sm font-bold text-dark uppercase tracking-wider">Books</h2>
              <select
                value={sortBy}
                onChange={e => setSortBy(e.target.value)}
                className="px-3 py-1.5 rounded-lg bg-light border-2 border-accent2/50 focus:border-accent1 focus:outline-none text-xs text-dark transition-colors cursor-pointer"
              >
                <option value="year_desc">Release date (newest first)</option>
                <option value="year_asc">Release date (oldest first)</option>
                <option value="title_asc">Title (A–Z)</option>
                <option value="title_desc">Title (Z–A)</option>
              </select>
            </div>

            {renderBookGrid(sortedBooks)}
          </>
        )}

        {books.length === 0 && (
          <p className="text-accent1/50 text-sm">No books for this author yet.</p>
        )}
      </div>

      {deleteTarget && (
        <ConfirmDeleteModal
          title="Delete Author"
          message={<>Permanently delete <strong>{deleteTarget.name}</strong>? This will remove all books, files, and data for this author.</>}
          busy={deleting}
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </div>
  );
}
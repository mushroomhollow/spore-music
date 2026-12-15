import { useState, useEffect } from 'react';
import { ArrowLeft, Play, Trash2 } from 'lucide-react';
import { fetchBook, deleteBook, deleteBookFile } from '../api/audiobooks';
import { usePlayer } from '../modules/player/PlayerContext';
import { getTileColor } from '../utils/theme';
import ConfirmDeleteModal from '../modules/library/ConfirmDeleteModal';
import MediaListRow from '../modules/library/MediaListRow';
import ExternalLinksEditor from '../modules/library/ExternalLinksEditor';
import ScanStatusLine from '../modules/library/ScanStatusLine';
import useScanStatus from '../modules/library/useScanStatus';

const FINISHED_THRESHOLD_SECONDS = 10;

import { formatDuration } from '../utils/formatDuration';

// Cover fallback chain: book → author → placeholder.
function coverUrl(book) {
  if (book.has_cover_art) return `/api/images/book/${book.id}`;
  if (book.author_has_cover_art) return `/api/images/author/${book.author_id}`;
  return undefined;
}

export default function BookDetailPage({ bookId, onNavigate, user }) {
  const [book, setBook] = useState(null);
  const [files, setFiles] = useState([]);
  const [progress, setProgress] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteFile, setDeleteFile] = useState(null);
  const [deletingFile, setDeletingFile] = useState(false);
  const isAdmin = user?.role === 'admin';
  const player = usePlayer();
  const { statuses } = useScanStatus();

  const refresh = () => {
    fetchBook(bookId)
      .then(data => {
        setBook(data.book || null);
        setFiles(data.files || []);
        setProgress(data.progress || null);
      })
      .catch(() => {});
  };

  useEffect(() => {
    if (!bookId) return;
    setLoading(true);
    setError(null);

    fetchBook(bookId)
      .then(data => {
        setBook(data.book || null);
        setFiles(data.files || []);
        setProgress(data.progress || null);
      })
      .catch(err => {
        console.error('Failed to load book:', err);
        setError('Could not load book details.');
      })
      .finally(() => setLoading(false));
  }, [bookId]);

  // Files that can play (have a file), in server order (chapter, then name)
  const playable = files.filter(f => f.has_file);

  const isFinished = progress &&
    progress.duration_seconds != null &&
    progress.total_position_seconds >= progress.duration_seconds - FINISHED_THRESHOLD_SECONDS;

  // Resolve where to start: the recorded current file, else walk the total
  // position across the ordered files to find the matching file + offset.
  const resolveStart = () => {
    if (playable.length === 0) return null;
    if (progress && progress.total_position_seconds > 0 && !isFinished) {
      const cur = playable.find(f => f.id === progress.book_file_id);
      if (cur) return { file: cur, offset: Math.max(0, progress.position_seconds || 0) };
      let acc = 0;
      for (const f of playable) {
        const dur = f.duration_seconds || 0;
        if (acc + dur >= progress.total_position_seconds) {
          return { file: f, offset: Math.max(0, progress.total_position_seconds - acc) };
        }
        acc += dur;
      }
      return { file: playable[playable.length - 1], offset: 0 };
    }
    return { file: playable[0], offset: null };
  };

  const buildQueue = (fromFile, resumeAt) => {
    const startIdx = playable.findIndex(f => f.id === fromFile.id);
    if (startIdx === -1) return [];
    return playable.slice(startIdx).map((f, i) => ({
      id: f.id,
      title: f.title || f.file_name || 'Chapter',
      artist_name: book?.title || 'Audiobook',
      stream_url: f.stream_url,
      progress_url: f.progress_url,
      resume_at: i === 0 ? (resumeAt ?? null) : null,
    }));
  };

  const handlePlay = () => {
    const start = resolveStart();
    if (!start) return;
    const queue = buildQueue(start.file, start.offset);
    if (queue.length > 0) player.play(queue);
  };

  const handlePlayFile = (f) => {
    const resumeAt = progress && progress.book_file_id === f.id && !isFinished && progress.position_seconds > 0
      ? progress.position_seconds
      : null;
    const queue = buildQueue(f, resumeAt);
    if (queue.length > 0) player.play(queue);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteBook(deleteTarget.id);
      setDeleteTarget(null);
      onNavigate('author', { authorId: book.author_id });
    } catch (err) {
      console.error('Failed to delete book:', err);
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteFile = async () => {
    if (!deleteFile || deletingFile) return;
    setDeletingFile(true);
    try {
      await deleteBookFile(bookId, deleteFile.id);
      setDeleteFile(null);
      refresh();
    } catch (err) {
      console.error('Failed to delete file:', err);
      setDeleteFile(null);
    } finally {
      setDeletingFile(false);
    }
  };

  if (loading) {
    return <div className="sm-loading">Loading book...</div>;
  }

  if (error || !book) {
    return (
      <div className="sm-error-state">
        <p className="text-danger text-sm">{error || 'Book not found.'}</p>
        <button onClick={() => onNavigate('audiobooks')} className="sm-btn-primary">
          <ArrowLeft size={16} /> Back
        </button>
      </div>
    );
  }

  // Current-file marker for rows
  const currentFileInProgress = progress && progress.book_file_id &&
    !isFinished && progress.position_seconds > 0;

  return (
    <div className="sm-page">
      {/* Breadcrumb */}
      <div className="sm-breadcrumb">
        <button onClick={() => onNavigate('audiobooks')} className="text-accent1 hover:text-dark transition-colors">
          Audiobooks
        </button>
        <span className="text-accent1/40">/</span>
        <button onClick={() => onNavigate('author', { authorId: book.author_id })} className="text-accent1 hover:text-dark transition-colors">
          {book.author_name}
        </button>
        <span className="text-accent1/40">/</span>
        <span className="text-dark">{book.title}</span>
      </div>

      <ScanStatusLine library="audiobooks" dirPrefix={book.relative_path} statuses={statuses} />

      {/* Content column */}
      <div className="flex-1 min-w-0">
        {/* Header */}
        <div className="flex gap-6 mb-6">
          {book.has_cover_art ? (
            <div
              className="w-32 h-32 md:w-40 md:h-40 rounded-2xl shrink-0 bg-cover bg-center shadow-lg"
              style={{ backgroundImage: `url(/api/images/book/${book.id})` }}
            />
          ) : (
            <div
              className="w-32 h-32 md:w-40 md:h-40 rounded-2xl shrink-0 shadow-lg"
              style={{ backgroundColor: getTileColor(book.id) }}
            />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <h1 className="text-2xl font-bold text-dark truncate">{book.title}</h1>
              {isAdmin && (
                <button
                  onClick={() => setDeleteTarget(book)}
                  className="p-1.5 rounded-lg text-danger/60 hover:text-danger hover:bg-danger/10 transition-colors shrink-0"
                  title="Delete book"
                >
                  <Trash2 size={18} /><span className="ml-0.5 text-[10px] leading-none">*</span>
                </button>
              )}
            </div>
            <div className="text-accent1 text-xs">
              <span>
                by {book.author_name}
                {book.year ? ` · ${book.year}` : ''}
              </span>
              <span className="block">
                {book.total_duration_seconds
                  ? `${formatDuration(book.total_duration_seconds)} · `
                  : ''}
                {book.file_count} file{book.file_count !== 1 ? 's' : ''}
                {progress && !isFinished && progress.total_position_seconds > 0
                  ? ` · ${formatDuration(progress.total_position_seconds)} in`
                  : ''}
              </span>
            </div>
            <div className="mt-1 text-accent1 text-xs">
              <ExternalLinksEditor
                entityType="book"
                entityId={book.id}
                source="Audible"
                links={book.external_links || []}
                description="The Audible link is used to fetch this book's cover."
                canEdit={isAdmin}
                onChanged={refresh}
                placeholder="Paste Audible book URL"
              />
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-col items-start gap-3 mb-6">
          <button
            onClick={handlePlay}
            disabled={playable.length === 0}
            className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-warn text-light font-bold text-sm hover:bg-dark transition-colors shadow-md disabled:opacity-50"
          >
            <Play size={16} />
            {progress && !isFinished && progress.total_position_seconds > 0 ? 'Resume' : 'Play'}
          </button>
          {isAdmin && (
            <button
              onClick={() => setDeleteTarget(book)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl sm-btn-danger-soft shadow-md"
            >
              <Trash2 size={16} /> Delete Book *
            </button>
          )}
        </div>

        {/* Files */}
        <h2 className="text-sm font-bold text-dark mb-3 uppercase tracking-wider">Files</h2>
        {files.length === 0 ? (
          <p className="text-accent1/50 text-sm">
            No audio files yet. Drop files into the book folder on the server, then run a scan from Settings → Library.
          </p>
        ) : (
          <div className="space-y-1">
            {files.map((f, idx) => {
              const rowInProgress = currentFileInProgress && progress.book_file_id === f.id;
              const rowPlayback = rowInProgress && f.duration_seconds
                ? Math.min(100, Math.round((progress.position_seconds / f.duration_seconds) * 100))
                : null;
              return (
                <MediaListRow
                  key={f.id}
                  index={idx + 1}
                  title={f.title || f.file_name || 'Chapter'}
                  meta={
                    <>
                      {f.file_name && <span className="text-accent1/70">{f.file_name}</span>}
                      {rowInProgress && <span className="text-accent1/70"> · Resumed</span>}
                    </>
                  }
                  duration={formatDuration(f.duration_seconds, '--:--')}
                  dimmed={!f.has_file}
                  playbackProgress={rowPlayback}
                  onClick={() => handlePlayFile(f)}
                  actions={[
                    {
                      key: 'play',
                      icon: <Play size={16} fill="currentColor" />,
                      title: 'Play from here',
                      tone: 'accent',
                      hidden: !f.has_file,
                      onClick: () => handlePlayFile(f),
                    },
                    ...(isAdmin ? [{
                      key: 'delete',
                      icon: <><Trash2 size={16} /><span className="ml-0.5 text-[10px] leading-none">*</span></>,
                      title: f.has_file ? 'Delete file from server' : 'Remove file',
                      tone: 'danger',
                      onClick: () => setDeleteFile(f),
                    }] : []),
                  ]}
                />
              );
            })}
          </div>
        )}
      </div>

      {/* ── Delete Book Confirmation Modal ── */}
      {deleteTarget && (
        <ConfirmDeleteModal
          title="Delete Book"
          message={<>Permanently delete <strong>{deleteTarget.title}</strong>? This will remove all audio files and listening progress for this book.</>}
          busy={deleting}
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      {/* ── Delete File Confirmation Modal ── */}
      {deleteFile && (
        <ConfirmDeleteModal
          title="Delete File"
          message={deleteFile.has_file
            ? <>Remove <strong>{deleteFile.file_name || deleteFile.title}</strong> from the server? The audio file will be deleted.</>
            : <>Remove <strong>{deleteFile.file_name || deleteFile.title}</strong>?</>}
          busy={deletingFile}
          onConfirm={handleDeleteFile}
          onCancel={() => setDeleteFile(null)}
        />
      )}
    </div>
  );
}

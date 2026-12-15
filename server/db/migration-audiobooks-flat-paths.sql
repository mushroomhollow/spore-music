-- Audiobooks: flatten book paths to <Author>/<Book>/ (series is DB-only).
-- Applied 2026-08-04. Books created before this change have
-- <Author>/<Series>/<Book> paths in books.relative_path,
-- books.cover_art_path, and book_files.relative_path — but the NAS
-- folders were already moved flat by hand, so this only rewrites DB
-- paths (stream/cover/reconcile all derive from these columns).
-- Re-run on prod before/after deploy if prod has audiobook data.

BEGIN;

-- Books: drop the middle (series) segment from relative_path and cover_art_path.
-- "Author/Series/Book[/cover.jpg]" -> "Author/Book[/cover.jpg]"
UPDATE books
SET relative_path = regexp_replace(relative_path, '^([^/]+)/([^/]+)/(.+)$', '\1/\3'),
    cover_art_path = regexp_replace(cover_art_path, '^([^/]+)/([^/]+)/(.+)$', '\1/\3')
WHERE series_id IS NOT NULL;

-- Book files: same treatment on file paths.
UPDATE book_files bf
SET relative_path = regexp_replace(bf.relative_path, '^([^/]+)/([^/]+)/(.+)$', '\1/\3')
FROM books b
WHERE bf.book_id = b.id AND b.series_id IS NOT NULL;

COMMIT;

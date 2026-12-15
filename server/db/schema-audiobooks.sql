-- Spore-Music Schema — Audiobooks
-- Run: psql -h localhost -U <db-user> -d <db-name> -f db/schema-audiobooks.sql

-- ── Authors (global — not owned by any user) ─────────────────
CREATE TABLE IF NOT EXISTS authors (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(500) NOT NULL,                 -- stored sanitized
    relative_path TEXT,                         -- author folder, root-relative
    has_cover_art BOOLEAN DEFAULT false,
    cover_art_path TEXT,                        -- 'Author Name/cover.jpg'
    metadata_loaded BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Identity is the folder, not the name.
CREATE UNIQUE INDEX IF NOT EXISTS authors_relative_path_key
  ON authors (relative_path) WHERE relative_path IS NOT NULL;

-- ── Book Series (global; one series belongs to one author) ──
CREATE TABLE IF NOT EXISTS book_series (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    title VARCHAR(500) NOT NULL,
    author_id UUID NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
    has_cover_art BOOLEAN DEFAULT false,
    cover_art_path TEXT,                        -- 'Author Name/Series Title/cover.jpg'
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(title, author_id)
);

-- ── Books (global) ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS books (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    title VARCHAR(500) NOT NULL,
    author_id UUID NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
    series_id UUID REFERENCES book_series(id) ON DELETE CASCADE,  -- NULL = standalone under author
    series_position NUMERIC(4,1),               -- 1, 1.5, 2 ... display "Book N" + sort
    year INTEGER,
    description TEXT,
    relative_path TEXT NOT NULL,                -- book dir, root-relative, no trailing slash
    has_cover_art BOOLEAN DEFAULT false,
    cover_art_path TEXT,                        -- 'Author/Book/cover.jpg'
    cover_source TEXT,                          -- 'itunes' | 'openlibrary' (which API produced the cover)
    metadata_loaded BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Identity is the folder, not the title.
CREATE UNIQUE INDEX IF NOT EXISTS books_author_id_relative_path_key
  ON books (author_id, relative_path) WHERE relative_path IS NOT NULL;

-- ── Book Files (per-book; one row per audio file) ────────────
CREATE TABLE IF NOT EXISTS book_files (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    title VARCHAR(500),                         -- 'Chapter 1' / file stem
    chapter_number INTEGER,                     -- NULL for single-file (m4b) books
    file_name TEXT,                             -- filename separate from title (podcast pattern)
    relative_path TEXT NOT NULL,                -- root-relative full file path
    file_format VARCHAR(10),                    -- mp3 / m4b / m4a / aac / flac / opus
    duration_seconds INTEGER,                   -- probed at reconcile
    file_size BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(book_id, relative_path)
);

-- ── Playback progress (per-user, per-book) ───────────────────
-- One row per user+book = "what books they've listened to".
-- total_position_seconds = position within the WHOLE book timeline
-- (sum of prior files' durations + offset in current file) → resume + display.
CREATE TABLE IF NOT EXISTS book_playback_progress (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    book_file_id UUID REFERENCES book_files(id) ON DELETE SET NULL,  -- current file; NULL after file deleted
    position_seconds INTEGER NOT NULL DEFAULT 0,        -- offset within current file
    total_position_seconds INTEGER NOT NULL DEFAULT 0,  -- position within whole book
    duration_seconds INTEGER,                            -- book total duration
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, book_id)
);

-- ── Indexes ──────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_book_series_author_id ON book_series(author_id);
CREATE INDEX IF NOT EXISTS idx_books_author_id ON books(author_id);
CREATE INDEX IF NOT EXISTS idx_books_series_id ON books(series_id);
CREATE INDEX IF NOT EXISTS idx_book_files_book_id ON book_files(book_id);
CREATE INDEX IF NOT EXISTS idx_book_progress_user_updated ON book_playback_progress(user_id, updated_at DESC);

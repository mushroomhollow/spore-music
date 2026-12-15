-- Unify external reference links.
--
-- Replaces the old per-service 'service' shape (Deezer / YouTube Music /
-- Spotify) with a single 'source' column and the same table shape for every
-- linked entity type. Existing link rows are dropped (clean rebuild).
--
-- Also removes the generic external-id columns that lived directly on entity
-- tables; those are now tracked in the reference-link tables.

DROP TABLE IF EXISTS artist_external_ids;
DROP TABLE IF EXISTS album_external_ids;

CREATE TABLE IF NOT EXISTS artist_external_ids (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  artist_id   UUID NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  source      VARCHAR(50) NOT NULL,
  url         TEXT NOT NULL,
  external_id VARCHAR(255) NOT NULL,
  label       VARCHAR(500) NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ DEFAULT now(),
  updated_at  TIMESTAMPTZ DEFAULT now(),
  UNIQUE (artist_id, source, label)
);
CREATE INDEX IF NOT EXISTS idx_artist_external_ids_artist ON artist_external_ids(artist_id);

CREATE TABLE IF NOT EXISTS album_external_ids (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  album_id    UUID NOT NULL REFERENCES albums(id) ON DELETE CASCADE,
  source      VARCHAR(50) NOT NULL,
  url         TEXT NOT NULL,
  external_id VARCHAR(255) NOT NULL,
  label       VARCHAR(500) NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ DEFAULT now(),
  updated_at  TIMESTAMPTZ DEFAULT now(),
  UNIQUE (album_id, source, label)
);
CREATE INDEX IF NOT EXISTS idx_album_external_ids_album ON album_external_ids(album_id);

CREATE TABLE IF NOT EXISTS author_external_ids (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  author_id   UUID NOT NULL REFERENCES authors(id) ON DELETE CASCADE,
  source      VARCHAR(50) NOT NULL,
  url         TEXT NOT NULL,
  external_id VARCHAR(255) NOT NULL,
  label       VARCHAR(500) NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ DEFAULT now(),
  updated_at  TIMESTAMPTZ DEFAULT now(),
  UNIQUE (author_id, source, label)
);
CREATE INDEX IF NOT EXISTS idx_author_external_ids_author ON author_external_ids(author_id);

CREATE TABLE IF NOT EXISTS book_external_ids (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  book_id     UUID NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  source      VARCHAR(50) NOT NULL,
  url         TEXT NOT NULL,
  external_id VARCHAR(255) NOT NULL,
  label       VARCHAR(500) NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ DEFAULT now(),
  updated_at  TIMESTAMPTZ DEFAULT now(),
  UNIQUE (book_id, source, label)
);
CREATE INDEX IF NOT EXISTS idx_book_external_ids_book ON book_external_ids(book_id);

CREATE TABLE IF NOT EXISTS podcast_external_ids (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  podcast_id  UUID NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
  source      VARCHAR(50) NOT NULL,
  url         TEXT NOT NULL,
  external_id VARCHAR(255) NOT NULL,
  label       VARCHAR(500) NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ DEFAULT now(),
  updated_at  TIMESTAMPTZ DEFAULT now(),
  UNIQUE (podcast_id, source, label)
);
CREATE INDEX IF NOT EXISTS idx_podcast_external_ids_podcast ON podcast_external_ids(podcast_id);

-- Generic external-id columns on entity tables are superseded.
ALTER TABLE authors  DROP COLUMN IF EXISTS external_id;
ALTER TABLE books    DROP COLUMN IF EXISTS external_id;
ALTER TABLE podcasts DROP COLUMN IF EXISTS itunes_id;
ALTER TABLE podcasts DROP COLUMN IF EXISTS audible_id;
-- External reference links — one table per linked entity type, identical shape.
--
-- Each row records an external URL for an entity plus the source it belongs to.
-- Sources are 'Deezer' (music: artist, album) and 'Audible' (audiobooks: author,
-- book; podcasts: podcast).
--
-- The library scan reads these to fetch cover images and metadata. URLs are
-- recorded exactly as supplied; nothing is inferred.
--
-- CREATE TABLE IF NOT EXISTS makes this safe to re-run, and it must sort AFTER
-- schema-podcasts.sql (hence the 'reference' prefix) because it references the
-- podcasts table.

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
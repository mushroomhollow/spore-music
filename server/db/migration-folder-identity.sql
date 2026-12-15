-- Folder paths become the identity for every library entity.
--
-- Filesystem is the source of truth: two folders are two entities even when
-- they carry the same name, and a name taken from an external source never
-- merges two folders. This replaces the name/title uniqueness that assumed one
-- artist per name and one album per (artist, title) — an artist may legitimately
-- re-release an album under the same title in a different year, so the title
-- cannot be part of an entity's identity.
--
-- Backfill derives each entity's folder from its child rows (tracks, books,
-- episodes), which already store the on-disk path.

-- ── artists: identity = the artist folder ──────────────────────
ALTER TABLE artists ADD COLUMN IF NOT EXISTS relative_path TEXT;

UPDATE artists a SET relative_path = s.p
  FROM (SELECT artist_id, min(split_part(relative_path, '/', 1)) AS p
          FROM tracks
         WHERE artist_id IS NOT NULL AND relative_path IS NOT NULL
         GROUP BY artist_id) s
 WHERE s.artist_id = a.id AND a.relative_path IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS artists_relative_path_key
  ON artists (relative_path) WHERE relative_path IS NOT NULL;

ALTER TABLE artists DROP CONSTRAINT IF EXISTS artists_name_key;

-- ── albums: identity = the album folder (Artist/Album) ─────────
ALTER TABLE albums ADD COLUMN IF NOT EXISTS relative_path TEXT;

UPDATE albums al SET relative_path = s.p
  FROM (SELECT album_id,
               min(split_part(relative_path, '/', 1) || '/' || split_part(relative_path, '/', 2)) AS p
          FROM tracks
         WHERE album_id IS NOT NULL AND relative_path IS NOT NULL
         GROUP BY album_id) s
 WHERE s.album_id = al.id AND al.relative_path IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS albums_artist_id_relative_path_key
  ON albums (artist_id, relative_path) WHERE relative_path IS NOT NULL;

ALTER TABLE albums DROP CONSTRAINT IF EXISTS albums_title_artist_id_key;

-- ── authors: identity = the author folder ──────────────────────
ALTER TABLE authors ADD COLUMN IF NOT EXISTS relative_path TEXT;

UPDATE authors au SET relative_path = s.p
  FROM (SELECT author_id, min(split_part(relative_path, '/', 1)) AS p
          FROM books
         WHERE author_id IS NOT NULL AND relative_path IS NOT NULL
         GROUP BY author_id) s
 WHERE s.author_id = au.id AND au.relative_path IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS authors_relative_path_key
  ON authors (relative_path) WHERE relative_path IS NOT NULL;

ALTER TABLE authors DROP CONSTRAINT IF EXISTS authors_name_key;

-- ── books: identity = the book folder (already stored) ─────────
CREATE UNIQUE INDEX IF NOT EXISTS books_author_id_relative_path_key
  ON books (author_id, relative_path) WHERE relative_path IS NOT NULL;

ALTER TABLE books DROP CONSTRAINT IF EXISTS books_author_id_title_key;

-- ── podcasts: identity = the podcast folder ────────────────────
ALTER TABLE podcasts ADD COLUMN IF NOT EXISTS relative_path TEXT;

UPDATE podcasts p SET relative_path = s.p
  FROM (SELECT podcast_id, min(split_part(relative_path, '/', 1)) AS p
          FROM podcast_episodes
         WHERE podcast_id IS NOT NULL AND relative_path IS NOT NULL
         GROUP BY podcast_id) s
 WHERE s.podcast_id = p.id AND p.relative_path IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS podcasts_relative_path_key
  ON podcasts (relative_path) WHERE relative_path IS NOT NULL;

ALTER TABLE podcasts DROP CONSTRAINT IF EXISTS podcasts_name_key;
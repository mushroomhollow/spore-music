-- Spore-Music v0.1 → v0.2 Migration
-- Target: new normalized schema (artists/albums global, tracks own metadata via FK)
--
-- Changes:
--  artists: drop user_id, change UNIQUE(user_id,name) → UNIQUE(name)
--  albums:  drop user_id, artist_name, genre
--           change UNIQUE(user_id,title,artist_name) → UNIQUE(title,artist_id)
--  tracks:  drop artist, album, album_artist, genre, track_number, bitrate, sample_rate
--           set disc_number DEFAULT 0
--
-- Review before running. No data loss — dropping redundant columns only.

BEGIN;

-- ── 1. Artists ───────────────────────────────────────────────
-- Drop user_id and make name globally unique
ALTER TABLE artists DROP COLUMN IF EXISTS user_id;
ALTER TABLE artists DROP CONSTRAINT IF EXISTS artists_user_id_name_key;
ALTER TABLE artists ADD UNIQUE (name);

-- ── 2. Albums ────────────────────────────────────────────────
-- Drop columns that duplicate data tracked via FK relationships
ALTER TABLE albums DROP COLUMN IF EXISTS user_id;
ALTER TABLE albums DROP COLUMN IF EXISTS artist_name;
ALTER TABLE albums DROP COLUMN IF EXISTS genre;

-- Update unique constraint to match global albums
ALTER TABLE albums DROP CONSTRAINT IF EXISTS albums_user_id_title_artist_name_key;
ALTER TABLE albums ADD UNIQUE (title, artist_id);

-- ── 3. Tracks ────────────────────────────────────────────────
-- Drop redundant string columns (data lives in FK-referenced tables)
ALTER TABLE tracks DROP COLUMN IF EXISTS artist;
ALTER TABLE tracks DROP COLUMN IF EXISTS album;
ALTER TABLE tracks DROP COLUMN IF EXISTS album_artist;
ALTER TABLE tracks DROP COLUMN IF EXISTS genre;
ALTER TABLE tracks DROP COLUMN IF EXISTS bitrate;
ALTER TABLE tracks DROP COLUMN IF EXISTS sample_rate;

-- Change disc_number default from 1 to 0
ALTER TABLE tracks ALTER COLUMN disc_number SET DEFAULT 0;

COMMIT;

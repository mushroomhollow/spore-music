-- Favorites — global favorite flags on albums and tracks.
-- NULL = not favorited; non-NULL = favorited at that timestamp.
ALTER TABLE albums ADD COLUMN IF NOT EXISTS favorited_at TIMESTAMPTZ;
ALTER TABLE tracks ADD COLUMN IF NOT EXISTS favorited_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_albums_favorited_at ON albums(favorited_at DESC);
CREATE INDEX IF NOT EXISTS idx_tracks_favorited_at ON tracks(favorited_at DESC);

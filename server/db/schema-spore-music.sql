-- Spore-Music Schema — Music Library Tables Only
-- Run schema.sql first for auth/user management, then this file.
-- Run: psql -h localhost -U <user> -d <database> -f schema-spore-music.sql

-- ── Artists (global — not owned by any user) ─────────────────
CREATE TABLE IF NOT EXISTS artists (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(500) NOT NULL,
    relative_path TEXT,                         -- artist folder, root-relative
    has_cover_art BOOLEAN DEFAULT false,
    cover_art_path TEXT,
    metadata_loaded BOOLEAN NOT NULL DEFAULT FALSE
);

-- Identity is the folder, not the name: two folders are two artists.
CREATE UNIQUE INDEX IF NOT EXISTS artists_relative_path_key
  ON artists (relative_path) WHERE relative_path IS NOT NULL;

-- ── Albums (global — not owned by any user) ──────────────────
CREATE TABLE IF NOT EXISTS albums (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    title VARCHAR(500) NOT NULL,
    artist_id UUID REFERENCES artists(id) ON DELETE SET NULL,
    relative_path TEXT,                         -- album folder 'Artist/Album'
    year INTEGER,
    has_cover_art BOOLEAN DEFAULT false,
    cover_art_path TEXT,
    metadata_loaded BOOLEAN NOT NULL DEFAULT FALSE,
    last_played_at TIMESTAMPTZ,
    favorited_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Identity is the folder, not the title: an artist may re-release an album
-- under the same title in a different year.
CREATE UNIQUE INDEX IF NOT EXISTS albums_artist_id_relative_path_key
  ON albums (artist_id, relative_path) WHERE relative_path IS NOT NULL;

-- ── Tracks (per-user — user_id scopes ownership) ─────────────
CREATE TABLE IF NOT EXISTS tracks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title VARCHAR(500) NOT NULL,
    artist_id UUID REFERENCES artists(id) ON DELETE SET NULL,
    album_id UUID REFERENCES albums(id) ON DELETE SET NULL,
    duration_seconds INTEGER,
    file_format VARCHAR(10),
    relative_path TEXT,
    file_size BIGINT,
    youtube_id VARCHAR(20),
    disc_number INTEGER DEFAULT 0,
    track_number INTEGER,
    favorited_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(user_id, relative_path)
);

-- ── Playlists (per-user) ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS playlists (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(200) NOT NULL,
    description TEXT,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_played_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── Playlist-Track Junction ──────────────────────────────────
CREATE TABLE IF NOT EXISTS playlist_tracks (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    playlist_id UUID NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id UUID NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(playlist_id, track_id)
);

-- ── Indexes ──────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_tracks_user_id ON tracks(user_id);
CREATE INDEX IF NOT EXISTS idx_tracks_artist_id ON tracks(artist_id);
CREATE INDEX IF NOT EXISTS idx_tracks_album_id ON tracks(album_id);
CREATE INDEX IF NOT EXISTS idx_albums_artist_id ON albums(artist_id);
CREATE INDEX IF NOT EXISTS idx_playlists_user_id ON playlists(user_id);

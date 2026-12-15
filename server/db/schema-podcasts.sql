-- Spore-Music Schema — Podcasts
-- Run: psql -h localhost -U admin -d spore_music_dev -f schema-podcasts.sql

-- ── Podcasts (global — not owned by any user) ────────────────
CREATE TABLE IF NOT EXISTS podcasts (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name VARCHAR(500) NOT NULL,
    relative_path TEXT,                         -- podcast folder, root-relative
    has_cover_art BOOLEAN DEFAULT false,
    cover_art_path TEXT,
    metadata_loaded BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Identity is the folder, not the name.
CREATE UNIQUE INDEX IF NOT EXISTS podcasts_relative_path_key
  ON podcasts (relative_path) WHERE relative_path IS NOT NULL;

-- ── Episodes (per-podcast) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS podcast_episodes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    podcast_id UUID NOT NULL REFERENCES podcasts(id) ON DELETE CASCADE,
    title VARCHAR(500) NOT NULL,
    episode_number INTEGER,
    published_at TIMESTAMPTZ,
    duration_seconds INTEGER,
    description TEXT,
    file_format VARCHAR(10),
    file_name TEXT,
    relative_path TEXT,
    file_size BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(podcast_id, relative_path)
);

-- ── Playback progress (per-user, per-episode) ────────────────
CREATE TABLE IF NOT EXISTS podcast_playback_progress (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    episode_id UUID NOT NULL REFERENCES podcast_episodes(id) ON DELETE CASCADE,
    position_seconds INTEGER NOT NULL DEFAULT 0,
    duration_seconds INTEGER,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, episode_id)
);

-- ── Ingestion columns (idempotent, applied incrementally) ────
ALTER TABLE podcast_episodes ADD COLUMN IF NOT EXISTS guid TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_episode_guid ON podcast_episodes(podcast_id, guid) WHERE guid IS NOT NULL;
ALTER TABLE podcast_episodes ADD COLUMN IF NOT EXISTS file_name TEXT;

-- ── Indexes ──────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_podcasts_name ON podcasts(name);
CREATE INDEX IF NOT EXISTS idx_podcast_episodes_podcast_id ON podcast_episodes(podcast_id);
CREATE INDEX IF NOT EXISTS idx_podcast_episodes_published_at ON podcast_episodes(published_at);
CREATE INDEX IF NOT EXISTS idx_progress_user_updated ON podcast_playback_progress(user_id, updated_at DESC);

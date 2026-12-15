-- Spore-Music Settings Module Schema
-- PostgreSQL

-- User settings (music player preferences)
CREATE TABLE IF NOT EXISTS user_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    -- Music file root path for this user (relative to music storage mount)
    music_path VARCHAR(500),
    -- Playback preferences
    playback_mode VARCHAR(20) NOT NULL DEFAULT 'sequential' CHECK (playback_mode IN ('sequential', 'shuffle', 'repeat_one', 'repeat_all')),
    audio_quality VARCHAR(10) NOT NULL DEFAULT 'high' CHECK (audio_quality IN ('low', 'medium', 'high', 'lossless')),
    -- UI preferences
    theme VARCHAR(40) NOT NULL DEFAULT 'retro',
    -- JSON blob for extensible preferences
    preferences JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_settings_user_id ON user_settings(user_id);

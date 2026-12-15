-- Spore-Music Custom Themes Schema
-- PostgreSQL
-- Stores user-created color themes

CREATE TABLE IF NOT EXISTS custom_themes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    dark_mode BOOLEAN NOT NULL DEFAULT false,
    colors JSONB NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(colors) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_custom_themes_user_id ON custom_themes(user_id);

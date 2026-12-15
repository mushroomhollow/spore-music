-- Global application settings (admin-managed, shared by all users).
-- Distinct from user_settings (per-user). Keys:
--   default_music_path  (text)  — root folder the library scan uses
--   restructure_files   (bool)  — true: scan moves files into Artist/(Year) Album
--                                 layout (resolving albums via Deezer, unmatched
--                                 files into "No Album"); false: catalog in place
CREATE TABLE IF NOT EXISTS app_settings (
    key        TEXT PRIMARY KEY,
    value      JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

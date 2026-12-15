-- Drop the machine-specific default that older schemas baked into the column.
--
-- user_settings.music_path used to default to a hard-coded library path. A
-- column DEFAULT cannot be overridden by an environment variable or the config
-- file, so a fresh database on somebody else's machine silently stored a path
-- that does not exist there, and every row created by the settings service
-- repeated it.
--
-- The per-user column stays (an admin may pin a root for a user), but it no
-- longer has a default and no longer has to be present: the global library root
-- — app_settings, else config — is what the app actually reads.
ALTER TABLE user_settings ALTER COLUMN music_path DROP DEFAULT;
ALTER TABLE user_settings ALTER COLUMN music_path DROP NOT NULL;

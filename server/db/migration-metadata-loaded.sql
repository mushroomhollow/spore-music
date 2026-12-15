-- Track whether an entity's metadata has been fully loaded.
--
-- False means "needs a metadata pass"; the scan only fetches external metadata
-- for an entity while this is false. It flips to true only when the whole pass
-- succeeds: the external link resolved, the source returned metadata, the cover
-- is on disk, and (for music with Override on) the tags wrote cleanly. Any
-- failure leaves it false so the next scan retries.
--
-- Existing rows start false, so the first scan after this performs one full
-- metadata pass across the library and then settles.
--
-- Changing an entity's external link resets it to false; nothing else does.

ALTER TABLE artists  ADD COLUMN IF NOT EXISTS metadata_loaded BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE albums   ADD COLUMN IF NOT EXISTS metadata_loaded BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE authors  ADD COLUMN IF NOT EXISTS metadata_loaded BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE books    ADD COLUMN IF NOT EXISTS metadata_loaded BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE podcasts ADD COLUMN IF NOT EXISTS metadata_loaded BOOLEAN NOT NULL DEFAULT FALSE;
-- Audiobooks: track which API produced each book cover.
-- Applied 2026-08-04. books.cover_source ('itunes' | 'openlibrary')
-- lets the refresh job re-fetch covers from the preferred source
-- (iTunes square/high-res) when the stored one is stale or NULL.
-- Existing rows stay NULL = "old source" → first refresh with the
-- Book cover images checkbox re-downloads them all from iTunes.

ALTER TABLE books ADD COLUMN IF NOT EXISTS cover_source TEXT;

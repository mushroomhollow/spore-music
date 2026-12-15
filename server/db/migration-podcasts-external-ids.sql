-- Spore-Music Migration — Podcasts: multiple external ids
-- Run: psql -h localhost -U <db-user> -d <db-name> -f db/migration-podcasts-external-ids.sql
--
-- Podcasts carry TWO named external ids (iTunes collection id and the
-- Audible ASIN), so the old generic external_id column becomes itunes_id
-- and audible_id is added. The columns that only served the removed
-- iTunes-ingestion / auto-download machinery are dropped.
--
-- Runs AFTER the schema files, so on a database that already had the old
-- shape, schema-podcasts.sql may have created an empty itunes_id first
-- (its CREATE TABLE is a no-op for an existing table, but be defensive).
-- The empty placeholder is dropped before the rename so the real value in
-- external_id is preserved rather than colliding.

DO $$
DECLARE
    has_external BOOLEAN;
    has_itunes   BOOLEAN;
    itunes_rows  BIGINT;
BEGIN
    SELECT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'podcasts' AND column_name = 'external_id') INTO has_external;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'podcasts' AND column_name = 'itunes_id') INTO has_itunes;

    IF has_external AND has_itunes THEN
        -- Both present: keep whichever holds data.
        SELECT COUNT(*) INTO itunes_rows FROM podcasts WHERE itunes_id IS NOT NULL;
        IF itunes_rows = 0 THEN
            ALTER TABLE podcasts DROP COLUMN itunes_id;   -- empty placeholder
            has_itunes := FALSE;
        ELSE
            ALTER TABLE podcasts DROP COLUMN external_id; -- superseded
            has_external := FALSE;
        END IF;
    END IF;

    IF has_external AND NOT has_itunes THEN
        ALTER TABLE podcasts RENAME COLUMN external_id TO itunes_id;
    END IF;
END $$;

ALTER TABLE podcasts ADD COLUMN IF NOT EXISTS audible_id TEXT;

ALTER TABLE podcasts DROP COLUMN IF EXISTS feed_url;
ALTER TABLE podcasts DROP COLUMN IF EXISTS auto_download;
ALTER TABLE podcasts DROP COLUMN IF EXISTS replace_oldest;

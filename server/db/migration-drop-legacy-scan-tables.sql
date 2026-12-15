-- Drop the legacy scan bookkeeping tables.
--
-- The music scan no longer persists its job in scan_jobs, and the album
-- metadata refresh queue is gone — both scans now run through the in-memory
-- library scan engine. Nothing reads these tables any more.

DROP TABLE IF EXISTS metadata_refresh_queue;
DROP TABLE IF EXISTS scan_jobs;
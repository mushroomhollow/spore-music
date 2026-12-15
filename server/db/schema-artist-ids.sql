-- Artist Aliases & External IDs
-- Run after schema.sql

-- ─── Alias names ──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS artist_aliases (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  artist_id   UUID NOT NULL REFERENCES artists(id) ON DELETE CASCADE,
  alias       VARCHAR(500) NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT now(),
  UNIQUE(artist_id, alias)
);

CREATE INDEX IF NOT EXISTS idx_artist_aliases_alias ON artist_aliases(alias);

-- ─── Known aliases ────────────────────────────────────────
INSERT INTO artist_aliases (artist_id, alias)
SELECT id, 'The Ocean Collective' FROM artists WHERE name = 'The Ocean'
AND NOT EXISTS (SELECT 1 FROM artist_aliases WHERE artist_id = artists.id AND alias = 'The Ocean Collective');

INSERT INTO artist_aliases (artist_id, alias)
SELECT id, 'Ghost B.C.' FROM artists WHERE name = 'Ghost'
AND NOT EXISTS (SELECT 1 FROM artist_aliases WHERE artist_id = artists.id AND alias = 'Ghost B.C.');

INSERT INTO artist_aliases (artist_id, alias)
SELECT id, 'The Devin Townsend Project' FROM artists WHERE name = 'Devin Townsend'
AND NOT EXISTS (SELECT 1 FROM artist_aliases WHERE artist_id = artists.id AND alias = 'The Devin Townsend Project');

INSERT INTO artist_aliases (artist_id, alias)
SELECT id, 'The Devin Townsend Band' FROM artists WHERE name = 'Devin Townsend'
AND NOT EXISTS (SELECT 1 FROM artist_aliases WHERE artist_id = artists.id AND alias = 'The Devin Townsend Band');

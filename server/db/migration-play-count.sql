-- A play *count*, not only the last time.
--
-- user_play_history held one row per user+item and bumped played_at on replay, which
-- answers "what did I play recently" but cannot answer "what do I play most" — the
-- number of plays was never stored. "Most played" sorts for artists, albums and
-- tracks all need it, so it is counted from here on.
--
-- Existing rows are set to 1: each one records at least one play, which is the least
-- wrong value to backfill with.
ALTER TABLE user_play_history
  ADD COLUMN IF NOT EXISTS play_count INTEGER NOT NULL DEFAULT 0;

UPDATE user_play_history SET play_count = 1 WHERE play_count = 0;

-- 0009: a stimulus per round.
-- "Another round" now means a new prompt AND a new hidden piece: every round
-- of the duel is its own invitation to write. The daily prompt (one per
-- language per day) stays for the Siege, whose rooms still share the day's
-- stimulus; the duel's prompts are keyed to the round they belong to.
-- Additive apart from the index drop, replaced by one per round. Apply
-- before the code that reads round_id.
ALTER TABLE daily_prompts ADD COLUMN round_id TEXT;
DROP INDEX IF EXISTS idx_daily_prompts_day;
CREATE UNIQUE INDEX IF NOT EXISTS idx_daily_prompts_round ON daily_prompts(round_id);

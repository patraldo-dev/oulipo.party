-- 0021: The writing clock. A player may open a round of a writing game under
-- the clock (Smuggle, Vanish, Duel, Siege, Sneakle): the server keeps when it
-- started and when it ends, so the page counts to the server's deadline and a
-- page that comes back finds the clock where it was. When it runs out the
-- sheet is blocked and what is there is sent, and such a round is not held to
-- every rule of the game (the dealt words need not all be used). Apply before
-- deploying the code that reads this.
CREATE TABLE IF NOT EXISTS writing_clocks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  game TEXT NOT NULL,
  round_key TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  done_at INTEGER,
  created_at TEXT DEFAULT (datetime('now'))
);

-- A round has one clock open at a time.
CREATE UNIQUE INDEX IF NOT EXISTS idx_writing_clocks_open
  ON writing_clocks (user_id, game, round_key) WHERE done_at IS NULL;

-- What a round played under the clock keeps: how long it was given, and how
-- long it took. Null in a round played without the clock.
ALTER TABLE smuggle_entries ADD COLUMN timed_minutes INTEGER;
ALTER TABLE smuggle_entries ADD COLUMN clock_seconds INTEGER;
ALTER TABLE vanish_entries ADD COLUMN timed_minutes INTEGER;
ALTER TABLE vanish_entries ADD COLUMN clock_seconds INTEGER;
ALTER TABLE oulipo_duel_rounds ADD COLUMN timed_minutes INTEGER;
ALTER TABLE oulipo_duel_rounds ADD COLUMN clock_seconds INTEGER;
ALTER TABLE siege_entries ADD COLUMN timed_minutes INTEGER;
ALTER TABLE siege_entries ADD COLUMN clock_seconds INTEGER;
ALTER TABLE sneak_entries ADD COLUMN timed_minutes INTEGER;
ALTER TABLE sneak_entries ADD COLUMN clock_seconds INTEGER;

-- A step of Vanish that was taken under the clock as it stood may not have
-- been cleared: the attempt is kept, and said so.
ALTER TABLE vanish_entries ADD COLUMN cleared INTEGER NOT NULL DEFAULT 1;
ALTER TABLE vanish_entries ADD COLUMN slips INTEGER NOT NULL DEFAULT 0;

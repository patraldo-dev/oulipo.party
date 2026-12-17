-- 0027: Vanish — passes played again. While few people play, a player whose
-- day is done for (the three steps cleared, or one the clock did not clear)
-- may ask for another pass: the consonant and the vowel after the day's in
-- their tiers, the same for everyone, and E again — the third step is always
-- the Perec. Each step
-- is checked in code as the day's is, with no model call, and kept apart from
-- the day's entries: the board, the card and the copied line count the first
-- pass alone. One row per step; `pass` is the pass's number in its day, from
-- 2 (a pass asked for and never written has no row: its letters are drawn the
-- same again). Apply before deploying the code that reads this.
CREATE TABLE IF NOT EXISTS vanish_replays (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  vanish_date TEXT NOT NULL,
  pass INTEGER NOT NULL,
  step INTEGER NOT NULL,
  banned_letter TEXT NOT NULL,
  story TEXT NOT NULL,
  word_count INTEGER NOT NULL,
  cleared INTEGER NOT NULL DEFAULT 1,
  slips INTEGER NOT NULL DEFAULT 0,
  timed_minutes INTEGER,
  clock_seconds INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS vanish_replays_player_day_locale_pass_step
  ON vanish_replays (user_id, vanish_date, locale, pass, step);

CREATE INDEX IF NOT EXISTS vanish_replays_day_locale
  ON vanish_replays (vanish_date, locale);

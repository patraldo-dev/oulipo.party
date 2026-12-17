-- 0028: Snowball. A daily snowball in three forms — words, letters, single:
-- every line grows by exactly one over the line before. Checked purely in
-- code, zero AI. One ball a day in each form for a player (replay 1), which
-- earns its medals at 5, 7 and 10 lines clean; the balls rolled again after
-- it (replay 2 and on) are kept and score nothing. A ball sent as the clock
-- ran out is kept as it stood, whatever it reached. A guest's balls go when
-- their day is old (prune.js) and come to their account on sign-in
-- (guest-claim.js). The per-address count of a day lives in
-- smuggle_guest_limits, like every game's: no table of its own.
-- Apply before deploying the code that reads this.
CREATE TABLE IF NOT EXISTS snowball_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  snowball_date TEXT NOT NULL,
  form TEXT NOT NULL,
  replay INTEGER NOT NULL DEFAULT 1,
  story TEXT NOT NULL,
  line_count INTEGER NOT NULL,
  reached INTEGER NOT NULL,
  medals INTEGER NOT NULL,
  word_count INTEGER NOT NULL,
  letter_count INTEGER NOT NULL,
  slips INTEGER NOT NULL DEFAULT 0,
  timed_minutes INTEGER,
  clock_seconds INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS snowball_entries_player
  ON snowball_entries (user_id, snowball_date, locale, form, replay);

CREATE INDEX IF NOT EXISTS snowball_entries_day_locale
  ON snowball_entries (snowball_date, locale, form, replay);

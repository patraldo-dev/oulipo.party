-- 0033: The Aduana (Customs), a memory game. The day's text — a fable, a
-- sonnet, the opening of a novel, a speech, the lead of an article — stands
-- with five words changed; it is worked out from the date in code (the bank
-- of src/lib/oulipo/canon), so there is no table of days and nothing is asked
-- of a model. A player's row of the day (customs_rounds) is opened when they
-- take a hint and closed by their inspection: the three hints at most, each
-- taken one at a time, are counted in `hints`; `words` keeps the five changed
-- words with what stood in their place and `marks` the five the player
-- marked, so that a round stands by itself; `inspected` says whether the
-- inspection was made. One inspection a day for a player and a language.
-- A guest's rounds go when their day is old (prune.js) and come to their
-- account on sign-in (guest-claim.js). No counter by address: a hint and an
-- inspection spend nothing.
-- The first shape of the game, which stood on staging alone, kept a table of
-- the prose Gulliver wrote for it: that table goes.
-- Apply before deploying the code that reads this.
DROP TABLE IF EXISTS customs_days;

CREATE TABLE IF NOT EXISTS customs_rounds (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  customs_date TEXT NOT NULL,
  text_id TEXT NOT NULL DEFAULT '',
  hints INTEGER NOT NULL DEFAULT 0,
  words TEXT NOT NULL DEFAULT '[]',
  marks TEXT NOT NULL DEFAULT '[]',
  found INTEGER NOT NULL DEFAULT 0,
  inspected INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS customs_rounds_player
  ON customs_rounds (user_id, customs_date, locale);

CREATE INDEX IF NOT EXISTS customs_rounds_day
  ON customs_rounds (customs_date, locale);

-- 0029: Miroir. A pool of ten lines for each of the day's three mirrors
-- (six words, first word, no letter), written once a day for a language and
-- kept in its own table: the rule's terms of the day, the subject its lines
-- speak of, the lines in the order they were kept, and the order they are
-- shown in. A player's poem is six of them in the order the player chose,
-- kept with the place each of its lines had in the pool as shown (counted
-- from zero) and with its lines: one a day in each mirror (replay 1), and
-- others made after it (replay 2 and on), kept and counting for nothing.
-- The choice between the two poems (the player's or Gulliver's) is the
-- entry's `choice`. Gulliver's poem is not a row: it is the first six of the
-- pool as they were kept. A guest's poems go when their day is old
-- (prune.js) and come to their account on sign-in (guest-claim.js). The
-- per-address count of a day lives in smuggle_guest_limits, like every
-- game's: no table of its own.
-- Apply before deploying the code that reads this.
CREATE TABLE IF NOT EXISTS miroir_pools (
  id TEXT PRIMARY KEY,
  locale TEXT NOT NULL,
  miroir_date TEXT NOT NULL,
  mirror TEXT NOT NULL,
  terms TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  lines TEXT NOT NULL,
  shown TEXT NOT NULL,
  model TEXT NOT NULL,
  reserved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS miroir_pools_day
  ON miroir_pools (miroir_date, locale, mirror);

CREATE INDEX IF NOT EXISTS miroir_pools_old
  ON miroir_pools (miroir_date);

CREATE TABLE IF NOT EXISTS miroir_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  miroir_date TEXT NOT NULL,
  mirror TEXT NOT NULL,
  replay INTEGER NOT NULL DEFAULT 1,
  places TEXT NOT NULL,
  poem TEXT NOT NULL,
  choice TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS miroir_entries_player
  ON miroir_entries (user_id, miroir_date, locale, mirror, replay);

CREATE INDEX IF NOT EXISTS miroir_entries_day_locale
  ON miroir_entries (miroir_date, locale, mirror, replay);

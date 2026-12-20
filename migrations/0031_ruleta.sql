-- 0031: Ruleta. A phrase written under one secret restriction, once for a
-- round of the day in a language, kept in ruleta_days: the kind of the
-- secret and its parameter, the phrase, the model that wrote it and whether
-- it came from the reserve instead. The day's own phrase is `no` 1; the
-- others, 2 and on, are the rounds played again after it, written when
-- first asked for. A round is a row of ruleta_rounds, with the secret it
-- was played on (kind, parameter and phrase, so that a round stands by
-- itself when its day's phrase is gone), the letters asked for and whether
-- each was in the phrase, the trail of its turns, the slice the wheel gave
-- and nobody has played yet, the turns spent, and how it ended: said the
-- phrase, named the secret, or ran out — with its medal and the turns it had
-- to spare. One round a day that counts (replay 1), and others after it
-- (replay 2 and on), kept and scoring nothing. A guest's rounds go when
-- their day is old (prune.js) and come to their account on sign-in
-- (guest-claim.js). The per-address count of a day lives in
-- smuggle_guest_limits, like every game's: no table of its own.
-- Apply before deploying the code that reads this.
CREATE TABLE IF NOT EXISTS ruleta_days (
  id TEXT PRIMARY KEY,
  locale TEXT NOT NULL,
  ruleta_date TEXT NOT NULL,
  no INTEGER NOT NULL DEFAULT 1,
  kind TEXT NOT NULL,
  param TEXT NOT NULL DEFAULT '',
  phrase TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  reserved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS ruleta_days_day
  ON ruleta_days (ruleta_date, locale, no);

CREATE INDEX IF NOT EXISTS ruleta_days_old
  ON ruleta_days (ruleta_date);

CREATE TABLE IF NOT EXISTS ruleta_rounds (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  ruleta_date TEXT NOT NULL,
  replay INTEGER NOT NULL DEFAULT 1,
  day_id TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL,
  param TEXT NOT NULL DEFAULT '',
  phrase TEXT NOT NULL,
  asked TEXT NOT NULL DEFAULT '[]',
  trail TEXT NOT NULL DEFAULT '[]',
  hints INTEGER NOT NULL DEFAULT 0,
  slice TEXT NOT NULL DEFAULT '',
  turns INTEGER NOT NULL DEFAULT 0,
  refunded INTEGER NOT NULL DEFAULT 0,
  phrase_said INTEGER NOT NULL DEFAULT 0,
  over INTEGER NOT NULL DEFAULT 0,
  won INTEGER NOT NULL DEFAULT 0,
  medal INTEGER NOT NULL DEFAULT 0,
  how TEXT NOT NULL DEFAULT '',
  ended_left INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS ruleta_rounds_player
  ON ruleta_rounds (user_id, ruleta_date, locale, replay);

CREATE INDEX IF NOT EXISTS ruleta_rounds_day
  ON ruleta_rounds (ruleta_date, locale, replay);

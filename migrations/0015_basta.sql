-- Basta: the paper game of categories, played once a day.
-- A day gives one letter, which comes from code, and Gulliver's own sheet,
-- written once per language per day and kept until a round closes. Each closed
-- round is stored with its verdicts and its points. A guest's rounds are
-- counted in smuggle_guest_limits, under a key of their own.
CREATE TABLE IF NOT EXISTS basta_days (
  id TEXT PRIMARY KEY,
  locale TEXT NOT NULL,
  basta_date TEXT NOT NULL,
  letter TEXT NOT NULL,
  answers TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS basta_days_day_locale
  ON basta_days (basta_date, locale);

CREATE TABLE IF NOT EXISTS basta_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  basta_date TEXT NOT NULL,
  day_id TEXT NOT NULL,
  letter TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  rows TEXT NOT NULL,
  table_size INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS basta_entries_player
  ON basta_entries (user_id, basta_date, locale);

CREATE INDEX IF NOT EXISTS basta_entries_day
  ON basta_entries (basta_date, locale, user_id);

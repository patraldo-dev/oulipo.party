-- Vanish: daily three-step solo lipogram (checked purely in code, zero AI).
-- One clean piece per (user, day, locale, step) where step is 1, 2 or 3.
CREATE TABLE IF NOT EXISTS vanish_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  vanish_date TEXT NOT NULL,
  step INTEGER NOT NULL,
  banned_letter TEXT NOT NULL,
  story TEXT NOT NULL,
  word_count INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE UNIQUE INDEX IF NOT EXISTS vanish_entries_user_day_locale_step
  ON vanish_entries (user_id, vanish_date, locale, step);

CREATE INDEX IF NOT EXISTS vanish_entries_day_locale
  ON vanish_entries (vanish_date, locale, user_id);

CREATE TABLE IF NOT EXISTS vanish_guest_limits (
  ip_hash TEXT NOT NULL,
  limit_date TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, limit_date)
);

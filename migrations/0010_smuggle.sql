-- 0010: Smuggle — the writing-first daily game.
-- One shared daily puzzle per language per day (prompt + Gulliver's hidden
-- piece + five distinctive words pulled from it), and one scored entry per
-- member per day per language. No foreign keys, matching the earlier tables.

CREATE TABLE IF NOT EXISTS smuggle_days (
  id TEXT PRIMARY KEY,
  locale TEXT NOT NULL,
  smuggle_date TEXT NOT NULL,
  prompt_text TEXT NOT NULL,
  gulliver_piece TEXT NOT NULL,
  words TEXT NOT NULL,
  model TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- One puzzle per language per day. The unique index settles the race when
-- two visitors warm the same day at the same moment.
CREATE UNIQUE INDEX IF NOT EXISTS idx_smuggle_days_unique
  ON smuggle_days(locale, smuggle_date);

CREATE TABLE IF NOT EXISTS smuggle_entries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  smuggle_date TEXT NOT NULL,
  day_id TEXT NOT NULL,
  story TEXT NOT NULL,
  word_count INTEGER NOT NULL,
  guesses TEXT NOT NULL,
  spotted TEXT NOT NULL,
  smuggled_words TEXT NOT NULL,
  decoys TEXT NOT NULL,
  smuggled INTEGER NOT NULL,
  spotted_count INTEGER NOT NULL,
  note TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

-- One scored play per member per day per language.
CREATE UNIQUE INDEX IF NOT EXISTS idx_smuggle_entries_player
  ON smuggle_entries(user_id, smuggle_date, locale);

-- Today's board: most words smuggled, tie-broken by the tighter piece.
CREATE INDEX IF NOT EXISTS idx_smuggle_entries_board
  ON smuggle_entries(smuggle_date, locale, smuggled DESC, word_count ASC, created_at ASC);

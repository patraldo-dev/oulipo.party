-- 0025: Smuggle — pages played again. While few people play, a player who
-- has handed in the day's page may ask for another: Gulliver writes a page
-- for them alone (the opening line, his hidden piece, five words of its own),
-- and the piece they write under it is kept and does not score — the day's
-- board, card and copied line count the first page alone. The day's own page
-- and entries stay where they are (smuggle_days, smuggle_entries), so nothing
-- that reads them meets a replay. One row per page: open while its piece is
-- not handed in (sent_at is null), complete after. Apply before deploying the
-- code that reads this.
CREATE TABLE IF NOT EXISTS smuggle_replays (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  smuggle_date TEXT NOT NULL,
  replay INTEGER NOT NULL,
  prompt_text TEXT NOT NULL,
  gulliver_piece TEXT NOT NULL,
  words TEXT NOT NULL,
  model TEXT,
  story TEXT NOT NULL DEFAULT '',
  word_count INTEGER NOT NULL DEFAULT 0,
  guesses TEXT NOT NULL DEFAULT '[]',
  spotted TEXT NOT NULL DEFAULT '[]',
  smuggled_words TEXT NOT NULL DEFAULT '[]',
  decoys TEXT NOT NULL DEFAULT '[]',
  smuggled INTEGER NOT NULL DEFAULT 0,
  spotted_count INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  scanner TEXT NOT NULL DEFAULT 'blind',
  timed_minutes INTEGER,
  clock_seconds INTEGER,
  sent_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- One page of each number per player, day and language. The unique index
-- settles two requests asking for a page at the same moment.
CREATE UNIQUE INDEX IF NOT EXISTS idx_smuggle_replays_player
  ON smuggle_replays(user_id, smuggle_date, locale, replay);

CREATE INDEX IF NOT EXISTS idx_smuggle_replays_day
  ON smuggle_replays(smuggle_date, locale);

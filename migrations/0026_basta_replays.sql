-- 0026: Basta — rounds played again. While few people play, a player who
-- closed the day's round of a variant may ask for another: another letter,
-- drawn for them, and a sheet of Gulliver's written for it. The sheet they
-- close under it is refereed as the day's is, scored against Gulliver alone
-- (the others wrote under the day's letter), and kept — but scoring nothing:
-- the day's board, card and copied line count the first round alone. The
-- day's own letter and sheet stay in basta_days, the day's rounds in
-- basta_entries, so nothing that reads them meets a round played again. One
-- row per round: open while its sheet is not closed (sent_at is null),
-- complete after. Apply before deploying the code that reads this.
CREATE TABLE IF NOT EXISTS basta_replays (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  basta_date TEXT NOT NULL,
  variant TEXT NOT NULL,
  replay INTEGER NOT NULL,
  letter TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  rows TEXT NOT NULL DEFAULT '[]',
  table_size INTEGER NOT NULL DEFAULT 1,
  answers TEXT NOT NULL,
  sent_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- One round of each number per player, day, language and variant. The unique
-- index settles two requests asking for a round at the same moment.
CREATE UNIQUE INDEX IF NOT EXISTS idx_basta_replays_player
  ON basta_replays(user_id, basta_date, locale, variant, replay);

CREATE INDEX IF NOT EXISTS idx_basta_replays_day
  ON basta_replays(basta_date, locale);

-- 0018: Basta in a room — one letter for the whole table, revealed when one
-- clock starts for everybody. Apply before deploying the code that reads these.

-- A room knows its game. The rooms there are, are Sneakle's; a Basta room is a
-- row of the same tables, and a code names a room of one game only.
ALTER TABLE sneak_rooms ADD COLUMN game TEXT NOT NULL DEFAULT 'sneak';

-- A round of Basta in a room: its letter, which nobody is told until the clock
-- starts, and one clock for everybody. `status` is 'open' from the countdown
-- to the end of the clock, 'judging' while Gulliver reads the sheets, and
-- 'scored' once the table is made. `gulliver` is his own sheet for that
-- letter, written when the round opens and shown with the table.
CREATE TABLE IF NOT EXISTS basta_room_rounds (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  round_no INTEGER NOT NULL,
  locale TEXT NOT NULL,
  -- The game's day the round was opened in.
  day TEXT NOT NULL,
  variant TEXT NOT NULL,
  letter TEXT NOT NULL,
  forbidden TEXT NOT NULL DEFAULT '',
  seconds INTEGER NOT NULL,
  gulliver TEXT,
  gulliver_score INTEGER,
  status TEXT NOT NULL DEFAULT 'open',
  -- To the millisecond, as the pages read them: every clock at the table is the server's.
  starts_at TEXT,
  ends_at TEXT,
  scored_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_basta_room_rounds_room_no ON basta_room_rounds(room_id, round_no);
CREATE INDEX IF NOT EXISTS idx_basta_room_rounds_room_day ON basta_room_rounds(room_id, day);

-- One sheet per player per round, made for whoever had the room open when the
-- round opened. `answers` is the sheet as its player closed it. `verdicts` is
-- what Gulliver said of it, by answer; `unread` says he was asked `tries`
-- times and could not read it; `claimed_at` is when an ask last took the
-- sheet to have him read it, so that two pages asking at once make one call.
-- `rows` and `score` are written when the round is scored.
CREATE TABLE IF NOT EXISTS basta_room_sheets (
  id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  answers TEXT,
  seconds INTEGER,
  closed_at TEXT,
  verdicts TEXT,
  unread INTEGER NOT NULL DEFAULT 0,
  rows TEXT,
  score INTEGER,
  judged_at TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  claimed_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_basta_room_sheets_round_player ON basta_room_sheets(round_id, user_id);
CREATE INDEX IF NOT EXISTS idx_basta_room_sheets_round_judged ON basta_room_sheets(round_id, judged_at);

-- 0012: Gulliver's customs scanner, and Sneakle.
-- No foreign keys, as the rest of the database keeps none. Apply before
-- deploying the code that reads these.

-- How Gulliver went about a Smuggle round: 'scan' when the customs scanner
-- ranked the words of the piece, 'blind' when he guessed. Rounds played before
-- this column existed read as 'blind'.
ALTER TABLE smuggle_entries ADD COLUMN scanner TEXT;

-- Sneakle: Smuggle against people. A room has a code and keeps it from day to
-- day; each day it has one round. Every player is dealt five words of their
-- own, from the same hidden piece the day's Smuggle words come from, writes a
-- piece hiding them and locks. Once all who are counted in have locked, each
-- player reads the others' pieces and picks five words in each. A dealt word
-- that gets past a reader scores for its writer; a dealt word a reader picks
-- scores for the reader, and a word picked that was not dealt costs them one.
CREATE TABLE IF NOT EXISTS sneak_rooms (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  locale TEXT NOT NULL,
  created_by TEXT NOT NULL,
  -- The game's day the room was started in, so that a daily limit is counted
  -- in the game's own calendar and not by the server's clock.
  start_day TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sneak_rooms_code ON sneak_rooms(code);

CREATE TABLE IF NOT EXISTS sneak_members (
  room_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  joined_at TEXT DEFAULT (datetime('now')),
  PRIMARY KEY (room_id, user_id)
);

-- One round per room per day. `status` is 'writing' while players are still
-- locking their pieces, 'guessing' once each reads the others', 'resolved'
-- once scored, or 'lapsed' when the day ended with fewer than two locked.
-- `day_id` names the day's Smuggle page: its stimulus, and the hidden piece
-- every player's words are dealt from.
CREATE TABLE IF NOT EXISTS sneak_rounds (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  locale TEXT NOT NULL,
  duel_date TEXT NOT NULL,
  day_id TEXT,
  status TEXT NOT NULL DEFAULT 'writing',
  players INTEGER NOT NULL DEFAULT 0,
  opened_at TEXT,
  resolved_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sneak_rounds_room_day ON sneak_rounds(room_id, duel_date);
CREATE INDEX IF NOT EXISTS idx_sneak_rounds_day ON sneak_rounds(duel_date, status);

-- One entry per player per round. A player counts for the day from the moment
-- they open the room (`present`) until they sit out, leave, or the day ends.
-- `words` is the hand dealt to them and nobody else; `story` is their piece.
-- How they did is written when the round resolves.
CREATE TABLE IF NOT EXISTS sneak_entries (
  id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  present INTEGER NOT NULL DEFAULT 1,
  words TEXT,
  story TEXT,
  word_count INTEGER,
  locked_at TEXT,
  -- When this player locked their picks on every other piece.
  guessed_at TEXT,
  smuggled INTEGER,
  caught INTEGER,
  score INTEGER,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sneak_entries_round_player ON sneak_entries(round_id, user_id);

-- What one reader picked in one piece: five words. Scored at resolution.
CREATE TABLE IF NOT EXISTS sneak_guesses (
  id TEXT PRIMARY KEY,
  round_id TEXT NOT NULL,
  entry_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  words TEXT NOT NULL,
  hits INTEGER,
  misses INTEGER,
  points INTEGER,
  detail TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sneak_guesses_entry_reader ON sneak_guesses(entry_id, user_id);
CREATE INDEX IF NOT EXISTS idx_sneak_guesses_round_reader ON sneak_guesses(round_id, user_id);

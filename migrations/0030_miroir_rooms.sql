-- 0030: Miroir in a room. A room is a row of sneak_rooms with game 'miroir'
-- (rooms.js); what is the room's own is here. A round has one of the day's
-- three mirrors, in a circle from the lightest, with the day's word and the
-- day's letter in `terms`, and goes from writing to assembling to voting,
-- and then is done. Each player writes three lines under the mirror — a row
-- a line, in its place 1 to 3 — and Gulliver brings three of the day's pool:
-- his are rows too, under the writer 'gulliver', and `gulliver` holds the
-- places they had in the pool as it was kept. `window` is which three of the
-- pool he brings: the first round of a mirror in a room takes the first
-- three, and so on. When the writing closes, `pool` is set to the ids of the
-- round's lines in the order they are shown, and Gulliver's poem is kept
-- with the players'. A poem is six places of the pool as shown; a vote is
-- the poem held best and the line held best, never one's own. The points of
-- a round are counted from its votes whenever they are read: nothing is
-- kept but the votes. A room's rounds stay, as those of the other rooms do.
-- Apply before deploying the code that reads this.
CREATE TABLE IF NOT EXISTS miroir_rounds (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    round_no INTEGER NOT NULL,
    day TEXT NOT NULL,
    mirror TEXT NOT NULL,
    terms TEXT NOT NULL,
    window INTEGER NOT NULL DEFAULT 0,
    gulliver TEXT NOT NULL DEFAULT '[]',
    pool TEXT NOT NULL DEFAULT '[]',
    phase TEXT NOT NULL DEFAULT 'writing',
    closed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS miroir_rounds_room ON miroir_rounds (room_id, round_no);
CREATE INDEX IF NOT EXISTS miroir_rounds_day ON miroir_rounds (day);

CREATE TABLE IF NOT EXISTS miroir_room_lines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    place INTEGER NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS miroir_room_lines_writer ON miroir_room_lines (round_id, user_id, place);
CREATE INDEX IF NOT EXISTS miroir_room_lines_round ON miroir_room_lines (round_id);

CREATE TABLE IF NOT EXISTS miroir_room_poems (
    id TEXT PRIMARY KEY,
    round_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    places TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS miroir_room_poems_poet ON miroir_room_poems (round_id, user_id);

CREATE TABLE IF NOT EXISTS miroir_room_votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    poem_id TEXT,
    line_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS miroir_room_votes_voter ON miroir_room_votes (round_id, user_id);
CREATE INDEX IF NOT EXISTS miroir_room_votes_poem ON miroir_room_votes (round_id, poem_id);

-- 0032: Ruleta in a room. A room is a row of sneak_rooms with game 'ruleta'
-- (rooms.js); what is the room's own is here. A round is one phrase Gulliver
-- wrote under a secret restriction: a row of ruleta_days, which it names by
-- `day_id` — so no two rounds ever play one phrase — and keeps besides in its
-- own columns, so that it stands by itself when the day's phrase is gone. The
-- players spin the same wheel of eight slices and ask for letters in turn, in
-- the order they entered the room: `turn_user` is whose turn it is, `turn_at`
-- when it began (the turn passes by itself when its minute is spent) and
-- `slice` the slice the wheel gave, waiting to be played. Every move is a row
-- of ruleta_room_moves, and the points are counted from them whenever they are
-- read: a letter's places at the slice's value, and the bonus of an ending.
-- A round ends by the secret named, the phrase said, the phrase completed
-- letter by letter, or by whoever runs the room closing it (`how`, `winner`).
-- A room's rounds stay, as those of the other rooms do.
-- Apply before deploying the code that reads this.
CREATE TABLE IF NOT EXISTS ruleta_room_rounds (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    round_no INTEGER NOT NULL,
    day TEXT NOT NULL,
    day_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    param TEXT NOT NULL DEFAULT '',
    phrase TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    reserved INTEGER NOT NULL DEFAULT 0,
    phase TEXT NOT NULL DEFAULT 'playing',
    slice TEXT NOT NULL DEFAULT '',
    turn_user TEXT NOT NULL DEFAULT '',
    turn_at TEXT NOT NULL DEFAULT '',
    turn_no INTEGER NOT NULL DEFAULT 1,
    how TEXT NOT NULL DEFAULT '',
    winner TEXT NOT NULL DEFAULT '',
    ended_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ruleta_room_rounds_room ON ruleta_room_rounds (room_id, round_no);
CREATE UNIQUE INDEX IF NOT EXISTS ruleta_room_rounds_phrase ON ruleta_room_rounds (day_id);
CREATE INDEX IF NOT EXISTS ruleta_room_rounds_day ON ruleta_room_rounds (day);

-- A move of a round: a letter asked for (`letter`, `found`, the `slice` it was
-- asked under and its `points`), a hint taken, a naming (`phrase` when the
-- phrase was said, `ok` when it was right, `weaker` for a lesser truth, and
-- the kind named in `why`), a turn passed (`why` is `time` or `gone`), or the
-- ending (`why` is `how`, `phrase` set when the phrase was said or completed).
CREATE TABLE IF NOT EXISTS ruleta_room_moves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,
    letter TEXT NOT NULL DEFAULT '',
    found INTEGER NOT NULL DEFAULT 0,
    slice TEXT NOT NULL DEFAULT '',
    points INTEGER NOT NULL DEFAULT 0,
    ok INTEGER NOT NULL DEFAULT 0,
    weaker INTEGER NOT NULL DEFAULT 0,
    phrase INTEGER NOT NULL DEFAULT 0,
    why TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ruleta_room_moves_round ON ruleta_room_moves (round_id, id);

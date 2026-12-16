-- 0023: The rooms together. A round of Sneakle may have its clock stopped by
-- the first whole piece, and keeps who stopped it; a piece may carry points
-- besides what its words earned — for stopping the clock, and for a challenge
-- brought to Gulliver — and a challenge's ruling is kept with the round. The
-- chat of a room, which goes with the room; and who is in a room's voice
-- call, for as long as they are. Apply before deploying the code that reads
-- this.
ALTER TABLE sneak_rounds ADD COLUMN clock_stopped_by TEXT;
ALTER TABLE sneak_entries ADD COLUMN bonus INTEGER NOT NULL DEFAULT 0;

-- A challenge brought to Gulliver in a round's reading: one per reader. The
-- verdict is 'out' when the piece is taken from the round, 'in' when it
-- stays; `why` is Gulliver's one line, about the stimulus and nothing else.
CREATE TABLE sneak_challenges (
    round_id TEXT NOT NULL,
    challenger TEXT NOT NULL,
    target TEXT NOT NULL,
    verdict TEXT NOT NULL,
    why TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    PRIMARY KEY (round_id, challenger)
);

-- The chat of a room. It goes with the room: gone when the room has been
-- quiet a quarter of an hour, and each night whatever is left.
-- `room_chat_rooms` says when the room was last asked after, which is how the
-- server knows it is empty.
CREATE TABLE room_chat (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game TEXT NOT NULL,
    room_code TEXT NOT NULL,
    user_id TEXT NOT NULL,
    text TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX room_chat_room ON room_chat (game, room_code, id);
CREATE TABLE room_chat_rooms (
    game TEXT NOT NULL,
    room_code TEXT NOT NULL,
    asked_at TEXT NOT NULL,
    PRIMARY KEY (game, room_code)
);

-- Who is in the voice call of a room, and the sessions the SFU gave them. A
-- row stands only while its page asks after the room.
CREATE TABLE room_voice (
    game TEXT NOT NULL,
    room_code TEXT NOT NULL,
    user_id TEXT NOT NULL,
    speak_session TEXT,
    speak_mid TEXT,
    hear_session TEXT,
    seen_at TEXT NOT NULL,
    PRIMARY KEY (game, room_code, user_id)
);

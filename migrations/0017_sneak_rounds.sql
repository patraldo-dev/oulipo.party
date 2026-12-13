-- 0017: Sneakle rooms with someone at the helm, and as many rounds a day as
-- the table wants. Apply before deploying the code that reads these.

-- Who runs a room: the one who may take a player out of it, and hand it on.
-- Every room already open goes to whoever started it.
ALTER TABLE sneak_rooms ADD COLUMN host_id TEXT;
UPDATE sneak_rooms SET host_id = created_by;

-- When a player's page last asked after the room, so the room can tell who is
-- at the table and who has gone.
ALTER TABLE sneak_members ADD COLUMN seen_at TEXT;

-- Rounds are numbered in a room, and a room may have as many in a day as it
-- likes. What is already there is numbered, a room at a time, by its day.
ALTER TABLE sneak_rounds ADD COLUMN round_no INTEGER NOT NULL DEFAULT 1;
UPDATE sneak_rounds
   SET round_no = (SELECT COUNT(*) FROM sneak_rounds AS earlier
                    WHERE earlier.room_id = sneak_rounds.room_id
                      AND earlier.duel_date <= sneak_rounds.duel_date);
DROP INDEX IF EXISTS idx_sneak_rounds_room_day;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sneak_rounds_room_no ON sneak_rounds(room_id, round_no);
CREATE INDEX IF NOT EXISTS idx_sneak_rounds_room_date ON sneak_rounds(room_id, duel_date);

-- A round's own page, when it is not the day's: its stimulus, and the hidden
-- piece every hand is dealt from. The first round of a day stays on the day's
-- Smuggle page.
ALTER TABLE sneak_rounds ADD COLUMN own_page INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sneak_rounds ADD COLUMN prompt_text TEXT;
ALTER TABLE sneak_rounds ADD COLUMN gulliver_piece TEXT;

-- Whoever steps out of a round stays out of it. Asking after the room counts
-- a player in who has no piece in the round; it no longer counts back in one
-- who chose to sit it out.
ALTER TABLE sneak_entries ADD COLUMN sat_out INTEGER NOT NULL DEFAULT 0;

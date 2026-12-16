-- 0024: Duels played again the same day. While few people play, nothing
-- stops a player at the day's first duel: once it is decided, another can be
-- asked for, each exchange with a stimulus and a hidden piece of its own. The
-- first duel stays the day's — the one the board, the card and the copied
-- line count — and the others are saved and do not score. This column says
-- which duel of its day a round belongs to. Every round before it belonged to
-- the day's duel, by the earlier rule of one duel a day, so they all take 1.
-- Apply before deploying the code that reads this.
ALTER TABLE oulipo_duel_rounds ADD COLUMN duel_no INTEGER NOT NULL DEFAULT 1;

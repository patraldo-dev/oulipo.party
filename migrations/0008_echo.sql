-- 0008: the echo.
-- A round's hidden piece is revealed at its lock. On the same day's prompt,
-- Gulliver reuses about a third of his own vocabulary — so a word he showed
-- in an earlier round is likely to be in his next piece too. When the writer
-- weaves such a word in and it hits, it pays a bonus on top of its share:
-- knowledge earned in round one, spent in round two.
-- Additive only. Apply before the code that reads these columns.
ALTER TABLE oulipo_duel_rounds ADD COLUMN echo_hits INTEGER;
ALTER TABLE oulipo_duel_rounds ADD COLUMN echo_bonus INTEGER;

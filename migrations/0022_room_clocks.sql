-- 0022: The clock of a room, and the clock of a reading. A round of Sneakle
-- or of Siege may be put under one clock for everyone in the room: the round
-- keeps how long it was given, when its sheet opens and when the clock runs
-- out, and who lit it. The server alone reads these: at zero it leaves out
-- whoever has not locked. A round of Sneakle also keeps, per player, how long
-- the reading took when the reader chose a clock for it. Apply before
-- deploying the code that reads this.
ALTER TABLE sneak_rounds ADD COLUMN clock_minutes INTEGER;
ALTER TABLE sneak_rounds ADD COLUMN clock_starts_at TEXT;
ALTER TABLE sneak_rounds ADD COLUMN clock_ends_at TEXT;
ALTER TABLE sneak_rounds ADD COLUMN clock_by TEXT;

ALTER TABLE siege_rounds ADD COLUMN clock_minutes INTEGER;
ALTER TABLE siege_rounds ADD COLUMN clock_starts_at TEXT;
ALTER TABLE siege_rounds ADD COLUMN clock_ends_at TEXT;
ALTER TABLE siege_rounds ADD COLUMN clock_by TEXT;

-- A reading under the clock: how long it was given, and how long it took.
-- Null in a reading that had no clock.
ALTER TABLE sneak_entries ADD COLUMN read_timed_minutes INTEGER;
ALTER TABLE sneak_entries ADD COLUMN read_clock_seconds INTEGER;

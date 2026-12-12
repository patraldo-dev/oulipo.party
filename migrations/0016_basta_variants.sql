-- Basta's variants, the second wall under the game's name: each variant that
-- is played has its own sheet for the day (its own letter), and a player
-- closes one round of each a day. What is already there is the classic's.
ALTER TABLE basta_days ADD COLUMN variant TEXT NOT NULL DEFAULT 'classico';
ALTER TABLE basta_entries ADD COLUMN variant TEXT NOT NULL DEFAULT 'classico';

DROP INDEX IF EXISTS basta_days_day_locale;
CREATE UNIQUE INDEX IF NOT EXISTS basta_days_day_variant
  ON basta_days (basta_date, locale, variant);

DROP INDEX IF EXISTS basta_entries_player;
CREATE UNIQUE INDEX IF NOT EXISTS basta_entries_player_variant
  ON basta_entries (user_id, basta_date, locale, variant);

DROP INDEX IF EXISTS basta_entries_day;
CREATE INDEX IF NOT EXISTS basta_entries_variant_day
  ON basta_entries (basta_date, locale, variant, user_id);

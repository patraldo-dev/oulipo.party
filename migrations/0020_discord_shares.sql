-- 0020: What has been shared to the site's Discord channel. Apply before
-- deploying the code that reads this.

-- One row per result per player, so that a result is posted once however many
-- times its page is reloaded, and the day's cards can be counted. Nothing of
-- a result is kept here: a card is made again, from the game's own tables,
-- each time it is asked for.
--
-- `round_key` names the result inside its game: the day and the language for
-- a round played alone (and the variant, for Basta), the round's own id in a
-- room. `day` is the game's day the result belongs to.
CREATE TABLE IF NOT EXISTS discord_shares (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  game TEXT NOT NULL,
  round_key TEXT NOT NULL,
  day TEXT NOT NULL,
  locale TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_discord_shares_once ON discord_shares(user_id, game, round_key);
CREATE INDEX IF NOT EXISTS idx_discord_shares_day ON discord_shares(day);

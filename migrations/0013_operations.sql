-- 0013_operations.sql
-- Two small tables for running the site under visitors.
--
-- Like every migration here, this file is applied by hand, one database at a
-- time, before any code that reads it is deployed there.

-- What Gulliver has written in a day, in Workers AI Neurons, counted against
-- the day's ceiling (src/lib/server/budget.js). One row a day.
CREATE TABLE IF NOT EXISTS ai_budget (
  day TEXT PRIMARY KEY,
  neurons INTEGER NOT NULL DEFAULT 0
);

-- Who is writing a piece of the day right now, so that visitors arriving
-- together wait for one writing instead of each ordering their own
-- (src/lib/server/once.js). A row lives only while its writing is under way;
-- `token` names the writer, so that only that writer's row can be taken over.
CREATE TABLE IF NOT EXISTS day_locks (
  name TEXT PRIMARY KEY,
  token TEXT NOT NULL
);

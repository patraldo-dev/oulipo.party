-- 0011: daily per-IP limit for anonymous Smuggle plays.
-- Stores only a daily salted SHA-256 hash of the client IP (never the raw
-- address), capping cookie-clearing loops while leaving generous headroom
-- for households and trilingual testers.

CREATE TABLE IF NOT EXISTS smuggle_guest_limits (
  ip_hash TEXT NOT NULL,
  limit_date TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (ip_hash, limit_date)
);

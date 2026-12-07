-- Demo table: how many times each user ran /ping. user_key is HMAC-SHA-256(storage.userIdKey, user id),
-- so no raw Discord user ids are stored.
CREATE TABLE ping_counts (
  user_key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  last_ping_at INTEGER NOT NULL
);

-- Gateway event ids already handled (gateway protocol v1 §4: deduplicate for at least 24 hours).
-- Pruned by the scheduled run.
CREATE TABLE gateway_events (
  id TEXT PRIMARY KEY,
  processed_at INTEGER NOT NULL
);

CREATE INDEX gateway_events_processed_at ON gateway_events (processed_at);

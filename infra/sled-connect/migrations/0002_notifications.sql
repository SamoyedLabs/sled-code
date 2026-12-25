CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  push_token TEXT,
  registration_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX devices_user ON devices(user_id);
-- One row per request, run, or bot event that already alerted.
CREATE TABLE alerts (
  id TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL
);
CREATE INDEX alerts_sent ON alerts(sent_at);
CREATE TABLE apns_tokens (key_id TEXT PRIMARY KEY, token TEXT NOT NULL, issued_at INTEGER NOT NULL);

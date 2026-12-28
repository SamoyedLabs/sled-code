-- The latest state of each chat an agent is working in, so one card can show them all. A row goes
-- 15 minutes after the chat finishes. A chat that is done with keeps an empty row for a while, so
-- that a copy of an older signed update cannot bring it back.
CREATE TABLE agent_activity (
  environment_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  state_json TEXT,
  signed_at INTEGER NOT NULL,
  heard_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (environment_id, thread_id)
);
-- The one card a phone is showing, and what it was last sent.
CREATE TABLE live_activities (
  device_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  push_token TEXT NOT NULL,
  content_json TEXT,
  sent_at INTEGER NOT NULL,
  stale_at INTEGER
);
CREATE INDEX live_activities_user ON live_activities(user_id);

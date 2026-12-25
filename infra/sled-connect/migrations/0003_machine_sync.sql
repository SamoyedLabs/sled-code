CREATE TABLE sync_machines (
  environment_id TEXT PRIMARY KEY REFERENCES environments(id),
  public_key TEXT NOT NULL,
  sealed_key TEXT
);
CREATE TABLE sync_items (
  id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL UNIQUE,
  size INTEGER NOT NULL
);
CREATE TABLE sync_parts (
  item_id TEXT NOT NULL REFERENCES sync_items(id),
  part INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (item_id, part)
);

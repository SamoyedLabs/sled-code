-- Ports explicitly marked public for edge proxying via p-<port>-<suffix>.<TUNNEL_DOMAIN>.
-- Private ports need no row here; any non-Sled port is privately reachable with a Sled cookie.
CREATE TABLE exposed_ports (
  environment_id TEXT NOT NULL REFERENCES environments(id),
  port INTEGER NOT NULL,
  public INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (environment_id, port)
);
CREATE INDEX exposed_ports_env ON exposed_ports(environment_id);

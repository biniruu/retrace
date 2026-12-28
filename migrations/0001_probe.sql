-- Milestone 0 only. Replaced by the real schema in milestone 1.
CREATE TABLE probe_rows (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  path TEXT NOT NULL,
  active_ms INTEGER NOT NULL
);
CREATE INDEX probe_rows_day ON probe_rows (day);

CREATE TABLE probe_usage (
  day TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL
);

CREATE TABLE probe_cron (
  ran_at INTEGER PRIMARY KEY,
  deleted INTEGER NOT NULL
);

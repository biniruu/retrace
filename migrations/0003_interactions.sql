-- The rest of SPEC.md section 7. Every index here is used by a query that is
-- checked in tests/workers/schema.ts: D1 counts each index write.

CREATE TABLE clicks (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  pageview_id TEXT NOT NULL,
  path TEXT NOT NULL,
  ts INTEGER NOT NULL,
  device TEXT NOT NULL,
  selector TEXT NOT NULL,
  -- Percent of the element's size, and of the page's width.
  rel_x REAL NOT NULL,
  rel_y REAL NOT NULL,
  page_x_pct REAL NOT NULL,
  -- Pixels from the top of the page.
  page_y REAL NOT NULL,
  is_rage INTEGER NOT NULL DEFAULT 0,
  is_dead INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX clicks_site_path ON clicks (site_id, path, ts);
CREATE INDEX clicks_session ON clicks (session_id);

-- One row per page view. `cells` is a JSON array of cell, count, cell, count and
-- so on; `samples` is the sum of the counts, so that an older grid that arrives
-- late does not replace a newer one.
CREATE TABLE move_grids (
  pageview_id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  path TEXT NOT NULL,
  device TEXT NOT NULL,
  local_day TEXT NOT NULL,
  cells TEXT NOT NULL,
  samples INTEGER NOT NULL
);
CREATE INDEX move_grids_site_path ON move_grids (site_id, path, local_day);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  pageview_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  local_day TEXT NOT NULL,
  name TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('code', 'click')),
  -- JSON object.
  props TEXT
);
CREATE INDEX events_site_name ON events (site_id, name, ts);
CREATE INDEX events_session ON events (session_id);

CREATE TABLE click_events (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  name TEXT NOT NULL,
  selector TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE funnels (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  name TEXT NOT NULL,
  -- JSON array.
  steps TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

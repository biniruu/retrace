-- The first real tables, from SPEC.md section 7. Times are UTC milliseconds.
-- `local_day` is the date in the site's time zone. Visit and page view IDs are
-- 32 hex digits, made by the tracker.

CREATE TABLE sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  -- Public: it is in the install snippet.
  public_key TEXT NOT NULL UNIQUE,
  -- These lists are JSON arrays of strings.
  origins TEXT NOT NULL,
  timezone TEXT NOT NULL,
  consent_mode TEXT NOT NULL DEFAULT 'record' CHECK (consent_mode IN ('record', 'split', 'consent')),
  -- JSON object: text, position and accent color.
  banner TEXT,
  mask_selectors TEXT NOT NULL DEFAULT '[]',
  block_selectors TEXT NOT NULL DEFAULT '[]',
  allowed_params TEXT NOT NULL DEFAULT '[]',
  archived_at INTEGER
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  visitor_id TEXT,
  is_returning INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  local_day TEXT NOT NULL,
  entry_path TEXT NOT NULL,
  exit_path TEXT NOT NULL,
  referrer_host TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  country TEXT,
  device TEXT,
  browser TEXT,
  os TEXT,
  pageview_count INTEGER NOT NULL DEFAULT 0,
  active_ms INTEGER NOT NULL DEFAULT 0,
  rage_count INTEGER NOT NULL DEFAULT 0,
  dead_count INTEGER NOT NULL DEFAULT 0,
  quick_back_count INTEGER NOT NULL DEFAULT 0,
  replay_bytes INTEGER NOT NULL DEFAULT 0,
  replay_chunks INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX sessions_site_started ON sessions (site_id, started_at);
CREATE INDEX sessions_visitor ON sessions (visitor_id) WHERE visitor_id IS NOT NULL;

CREATE TABLE pageviews (
  id TEXT PRIMARY KEY,
  site_id TEXT NOT NULL,
  -- Missing for anonymous page counts.
  session_id TEXT,
  path TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  local_day TEXT NOT NULL,
  is_entry INTEGER NOT NULL DEFAULT 0,
  referrer_host TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  country TEXT,
  device TEXT,
  active_ms INTEGER NOT NULL DEFAULT 0,
  max_scroll_pct INTEGER NOT NULL DEFAULT 0,
  doc_w INTEGER,
  doc_h INTEGER,
  has_snapshot INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX pageviews_site_day ON pageviews (site_id, local_day);
CREATE INDEX pageviews_session ON pageviews (session_id);

-- Counts replay intake against the daily cap. `day` is a UTC date.
CREATE TABLE usage_daily (
  day TEXT PRIMARY KEY,
  replay_bytes INTEGER NOT NULL DEFAULT 0,
  replay_chunks INTEGER NOT NULL DEFAULT 0
);

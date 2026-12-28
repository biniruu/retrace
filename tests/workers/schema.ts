import assert from "node:assert/strict";
import { test } from "node:test";
import { query } from "../harness.ts";
import "./platform.ts";

test("the migrations build an empty database, and the sample site is in it", () => {
  assert.deepEqual(query("SELECT * FROM sites WHERE id = 'sample'"), [{
    id: "sample",
    name: "Fern & Field",
    public_key: "sample-site",
    origins: '["http://localhost:3004"]',
    timezone: "Europe/London",
    consent_mode: "record",
    banner: null,
    mask_selectors: "[]",
    block_selectors: "[]",
    allowed_params: "[]",
    archived_at: null,
  }]);
  for (const table of ["sessions", "pageviews", "usage_daily", "clicks", "move_grids", "events", "click_events", "funnels"]) {
    assert.deepEqual(query(`SELECT * FROM ${table}`), [], table);
  }
});

test("each main query is answered by its index", () => {
  const cases: [string, string][] = [
    ["SELECT * FROM sessions WHERE site_id = 'a' AND started_at > 1 ORDER BY started_at DESC, id DESC LIMIT 51", "sessions_site_started"],
    ["SELECT id FROM sessions WHERE visitor_id = 'a'", "sessions_visitor"],
    ["SELECT path, COUNT(*) FROM pageviews WHERE site_id = 'a' AND local_day BETWEEN 'b' AND 'c' GROUP BY path", "pageviews_site_day"],
    ["SELECT * FROM pageviews WHERE session_id = 'a'", "pageviews_session"],
    ["SELECT selector FROM clicks WHERE site_id = 'a' AND path = '/' AND ts BETWEEN 1 AND 2", "clicks_site_path"],
    ["SELECT * FROM clicks WHERE session_id = 'a'", "clicks_session"],
    ["SELECT cells FROM move_grids WHERE site_id = 'a' AND path = '/' AND local_day BETWEEN 'b' AND 'c'", "move_grids_site_path"],
    ["SELECT session_id FROM events WHERE site_id = 'a' AND name = 'b' AND ts BETWEEN 1 AND 2", "events_site_name"],
    ["SELECT * FROM events WHERE session_id = 'a'", "events_session"],
  ];
  for (const [sql, index] of cases) {
    const plan = query<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`).map((step) => step.detail);
    assert.match(plan[0], new RegExp(`^SEARCH \\w+ USING (COVERING )?INDEX ${index} `), sql);
  }
});

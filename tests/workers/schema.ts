import assert from "node:assert/strict";
import { test } from "node:test";
import { query } from "../harness.ts";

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
  for (const table of ["sessions", "pageviews", "usage_daily"]) {
    assert.deepEqual(query(`SELECT * FROM ${table}`), [], table);
  }
});

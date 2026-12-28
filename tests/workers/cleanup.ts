import assert from "node:assert/strict";
import { test } from "node:test";
import { eventsOf, execute, INGEST, makeBatch, OTHER_SITE, postBatch, query } from "../harness.ts";

const DAY_MS = 86_400_000;
const TABLES = ["sessions", "pageviews", "clicks", "move_grids", "events"];

/** A visit with a row in every table, and an anonymous page count, moved back in time. */
async function visitDaysAgo(days: number, site?: typeof OTHER_SITE) {
  const batch = { ...makeBatch(), ...(site && { site: site.key }) };
  const [pageview] = batch.events;
  const { click, move, custom } = eventsOf(pageview.id);
  const anonymous = { ...batch, session: null, events: makeBatch().events };
  assert.equal((await postBatch({ ...batch, events: [pageview, click, move, custom] }, site?.origin)).status, 204);
  assert.equal((await postBatch(anonymous, site?.origin)).status, 204);

  const time = Date.now() - days * DAY_MS;
  const day = new Date(time).toISOString().slice(0, 10);
  const ids = [batch.session.id, pageview.id, anonymous.events[0].id];
  execute("UPDATE sessions SET started_at = ?, local_day = ? WHERE id = ?", time, day, ids[0]);
  for (const id of ids.slice(1)) execute("UPDATE pageviews SET started_at = ?, local_day = ? WHERE id = ?", time, day, id);
  return ids;
}

const stored = (ids: string[]) => ids.flatMap((id) => [
  ...query("SELECT id FROM sessions WHERE id = ?1", id), ...query("SELECT id FROM pageviews WHERE id = ?1", id),
  ...query("SELECT id FROM clicks WHERE session_id = ?1", id), ...query("SELECT id FROM events WHERE session_id = ?1", id),
  ...query("SELECT pageview_id FROM move_grids WHERE pageview_id = ?1", id),
]).length;

test("the daily cleanup deletes visits older than 12 months, from every table", async () => {
  const old = [await visitDaysAgo(400), await visitDaysAgo(369, OTHER_SITE)];
  const recent = [await visitDaysAgo(363), await visitDaysAgo(1, OTHER_SITE)];
  for (const ids of [...old, ...recent]) assert.equal(stored(ids), 6);
  // More than one round can delete.
  execute(`INSERT INTO sessions (id, site_id, started_at, last_seen_at, local_day, entry_path, exit_path)
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 450)
    SELECT 'old-' || i, 'sample', 1, 1, '2000-01-01', '/', '/' FROM n`);
  execute("INSERT INTO usage_daily VALUES ('2000-01-01', 1, 1)");
  const before = Object.fromEntries(TABLES.map((table) => [table, query(`SELECT 1 FROM ${table}`).length]));

  const run = await fetch(`${INGEST}/cdn-cgi/local/scheduled`);
  assert.equal(run.status, 200, await run.text());

  for (const ids of old) assert.equal(stored(ids), 0);
  for (const ids of recent) assert.equal(stored(ids), 6);
  const gone = TABLES.map((table) => before[table] - query(`SELECT 1 FROM ${table}`).length);
  assert.deepEqual(gone, [452, 4, 2, 2, 2]);
  assert.deepEqual(query("SELECT * FROM usage_daily WHERE day < '2001'"), []);
  const [{ deleted }] = query("SELECT deleted FROM cleanups ORDER BY ran_at DESC LIMIT 1");
  assert.equal(deleted, 454);

  for (const table of ["clicks", "events", "pageviews"]) {
    assert.deepEqual(query(`SELECT 1 FROM ${table} WHERE session_id IS NOT NULL AND session_id NOT IN (SELECT id FROM sessions)`), [], table);
  }
  assert.deepEqual(query("SELECT 1 FROM move_grids WHERE pageview_id NOT IN (SELECT id FROM pageviews)"), []);
});

test("the cleanup finds old visits by index", () => {
  for (const [sql, index] of [
    ["SELECT id FROM sessions WHERE site_id IN (SELECT id FROM sites) AND started_at < 1 ORDER BY site_id, started_at, id LIMIT 9", "sessions_site_started"],
    ["SELECT id FROM pageviews WHERE site_id IN (SELECT id FROM sites) AND local_day < 'a' AND +session_id IS NULL LIMIT 9", "pageviews_site_day"],
  ]) {
    const plan = query<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`).map((step) => step.detail).join("; ");
    assert.match(plan, new RegExp(`SEARCH (sessions|pageviews) USING (COVERING )?INDEX ${index}`), sql);
  }
});

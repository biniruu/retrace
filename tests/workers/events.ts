import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, makeBatch, newId, OTHER_SITE, postBatch, postDeclaring, query } from "../harness.ts";

/** Every stored visit and page view, to show that a refused request adds none. */
const storedVisits = () => [
  ...query("SELECT id FROM sessions ORDER BY id"), ...query("SELECT id FROM pageviews ORDER BY id"),
];

test("a session and its page views are stored once, however often they are sent", async () => {
  const batch = makeBatch("/ferns");
  const second = {
    ...batch.events[0], id: newId(), path: "/moss", isEntry: false, startedAt: batch.session.startedAt + 5,
  };
  assert.equal((await postBatch(batch)).status, 204);
  assert.equal((await postBatch(batch)).status, 204);
  assert.equal((await postBatch({ ...batch, events: [second] })).status, 204);

  const { id, startedAt } = batch.session;
  const today = new Date(startedAt).toLocaleDateString("sv-SE", { timeZone: "Europe/London" });
  assert.deepEqual(
    query(`SELECT site_id, started_at, last_seen_at, local_day, entry_path, exit_path, pageview_count
           FROM sessions WHERE id = ?`, id),
    [{
      site_id: "sample", started_at: startedAt, last_seen_at: startedAt + 5, local_day: today,
      entry_path: "/ferns", exit_path: "/moss", pageview_count: 2,
    }],
  );
  assert.deepEqual(
    query(`SELECT id, site_id, path, started_at, local_day, is_entry
           FROM pageviews WHERE session_id = ? ORDER BY started_at`, id),
    [
      { id: batch.events[0].id, site_id: "sample", path: "/ferns", started_at: startedAt, local_day: today, is_entry: 1 },
      { id: second.id, site_id: "sample", path: "/moss", started_at: startedAt + 5, local_day: today, is_entry: 0 },
    ],
  );
});

test("the tracker can read the status of its request", async () => {
  for (const [batch, status] of [[makeBatch(), 204], ["{", 400]] as const) {
    const res = await postBatch(batch);
    assert.equal(res.status, status);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
  }
});

test("a refused batch stores nothing", async () => {
  const good = makeBatch();
  const [event] = good.events;
  const withSession = (change: object) => ({ ...good, session: { ...good.session, ...change } });
  const withEvent = (change: object) => ({ ...good, events: [{ ...event, ...change }] });
  const cases: [string, unknown, number][] = [
    ["not JSON", "{", 400],
    ["not an object", "[]", 400],
    ["no session", { ...good, session: undefined }, 400],
    ["no events", { ...good, events: [] }, 400],
    ["too many events", { ...good, events: Array.from({ length: 31 }, () => ({ ...event, id: newId() })) }, 400],
    ["short session ID", withSession({ id: "abc" }), 400],
    ["upper-case session ID", withSession({ id: newId().toUpperCase().replace(/^./, "A") }), 400],
    ["bad page view ID", withEvent({ id: `${newId()}0` }), 400],
    ["unknown event type", withEvent({ type: "other" }), 400],
    ["one bad event among good ones", { ...good, events: [event, { ...event, id: 1 }] }, 400],
    ["path without a slash", withEvent({ path: "ferns" }), 400],
    ["time that is not a number", withEvent({ startedAt: "now" }), 400],
    ["unknown site", { ...good, site: "someone-else" }, 404],
  ];
  const before = storedVisits();
  for (const [name, body, status] of cases) {
    assert.equal((await postBatch(body)).status, status, name);
  }
  for (const origin of ["https://evil.example", "http://localhost:3004.evil.example", "null", ""]) {
    assert.equal((await postBatch(good, origin)).status, 403, `origin "${origin}"`);
  }
  assert.equal(await postDeclaring("/v1/events", 64 * 1024 + 1), 413);
  assert.deepEqual(storedVisits(), before);
});

test("a site cannot add to another site's session", async () => {
  const batch = makeBatch();
  assert.equal((await postBatch(batch)).status, 204);
  const forged = { ...makeBatch("/forged"), site: OTHER_SITE.key, session: batch.session };
  const before = storedVisits();
  await postBatch(forged, OTHER_SITE.origin);
  assert.deepEqual(storedVisits(), before);
  assert.deepEqual(
    query("SELECT site_id, exit_path FROM sessions WHERE id = ?", batch.session.id),
    [{ site_id: "sample", exit_path: "/" }],
  );
});

test("the server removes parameters that the site does not allow", async () => {
  execute("UPDATE sites SET allowed_params = '[\"page\"]' WHERE id = 'sample'");
  const batch = makeBatch("/a?email=x@example.test&page=2#x@example.test");
  assert.equal((await postBatch(batch)).status, 204);
  execute("UPDATE sites SET allowed_params = '[]' WHERE id = 'sample'");
  assert.deepEqual(query("SELECT entry_path FROM sessions WHERE id = ?", batch.session.id), [{ entry_path: "/a?page=2" }]);
  assert.deepEqual(query("SELECT path FROM pageviews WHERE session_id = ?", batch.session.id), [{ path: "/a?page=2" }]);
});

test("unknown fields are dropped, and a wrong clock is corrected", async () => {
  const batch = makeBatch();
  const res = await postBatch({
    ...batch,
    session: { ...batch.session, startedAt: 1, note: "secret" },
    events: [{ ...batch.events[0], startedAt: 9e15, note: "secret" }],
  });
  assert.equal(res.status, 204);
  const rows = [
    ...query("SELECT * FROM sessions WHERE id = ?", batch.session.id),
    ...query("SELECT * FROM pageviews WHERE session_id = ?", batch.session.id),
  ];
  assert.equal(rows.length, 2);
  assert.doesNotMatch(JSON.stringify(rows), /secret/);
  for (const row of rows) assert.ok(Math.abs(Date.now() - Number(row.started_at)) < 60_000);
});

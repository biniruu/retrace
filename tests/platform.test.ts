import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  DASHBOARD, execute, INGEST, makeBatch, makeRows, newId, OTHER_SITE, type Platform, postBatch, postChunk, postDeclaring,
  postProbe, postProbeEvents, query, startPlatform, storedFiles,
} from "./harness.ts";

let platform: Platform;
before(async () => { platform = await startPlatform(); });
after(() => platform?.stop());

const api = async (path: string, token?: string) =>
  fetch(`${DASHBOARD}${path}`, token ? { headers: { "cf-access-jwt-assertion": token } } : {});

const totalViews = async () => {
  const res = await api("/api/probe", await platform.token());
  assert.equal(res.status, 200);
  const { days } = (await res.json()) as { days: { views: number }[] };
  return days.reduce((sum, d) => sum + d.views, 0);
};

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

test("the shell is static and holds no data", async () => {
  const res = await fetch(DASHBOARD);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /Retrace platform probe/);
  assert.match(html, /Loading/);
});

test("the API accepts only a valid Access token", async () => {
  const cases: [string, string | undefined, number][] = [
    ["valid", await platform.token(), 200],
    ["missing", undefined, 401],
    ["malformed", "not-a-token", 401],
    ["wrong audience", await platform.token({ audience: "someone-else" }), 401],
    ["wrong issuer", await platform.token({ issuer: "https://evil.example" }), 401],
    ["expired", await platform.token({ expires: "-5m" }), 401],
    ["wrong key", await platform.token({ wrongKey: true }), 401],
  ];
  for (const path of ["/api/probe", "/api/object?key=none"]) {
    for (const [name, token, status] of cases) {
      const expected = status === 200 && path.includes("object") ? 404 : status;
      assert.equal((await api(path, token)).status, expected, `${path}: ${name}`);
    }
  }
});

test("rows written by ingest are read by the dashboard, once each", async () => {
  const rows = makeRows(50);
  assert.equal((await postProbeEvents(rows)).status, 204);
  assert.equal((await postProbeEvents(rows)).status, 204);
  assert.equal(await totalViews(), 50);
});

test("ingest probes need the token", async () => {
  const body = JSON.stringify(makeRows(1));
  assert.equal((await fetch(`${INGEST}/probe/events`, { method: "POST", body })).status, 401);
  assert.equal((await postProbe("events", body, "wrong")).status, 401);
  assert.equal((await postProbe("chunk/refused", body, "")).status, 401);
});

test("ingest rejects bad event batches", async () => {
  assert.equal((await postProbeEvents([{ id: "x" }])).status, 400);
  assert.equal((await postProbeEvents([])).status, 400);
  const broken = await postProbe("events", "{");
  assert.equal(broken.status, 400);
  assert.equal(await postDeclaring("/probe/events", 70_000), 413);
});

test("a compressed chunk comes back byte for byte", async () => {
  const original = randomBytes(300_000);
  const body = gzipSync(original);
  const put = await postProbe("chunk/round-trip", body);
  assert.equal(put.status, 204);
  const res = await api("/api/object?key=round-trip", await platform.token());
  assert.equal(res.status, 200);
  assert.deepEqual(gunzipSync(Buffer.from(await res.arrayBuffer())), original);
});

test("ingest refuses an oversized chunk", async () => {
  assert.equal(await postDeclaring("/probe/chunk/too-big", 5 * 1024 * 1024 + 1), 413);
  assert.equal((await api("/api/object?key=too-big", await platform.token())).status, 404);
});

test("the cron deletes only rows past retention", async () => {
  const before = await totalViews();
  assert.equal((await postProbeEvents(makeRows(7, () => 400))).status, 204);
  const run = await fetch(`${INGEST}/cdn-cgi/local/scheduled`);
  assert.equal(run.status, 200, await run.text());

  const res = await api("/api/probe", await platform.token());
  const { lastCron } = (await res.json()) as { lastCron: { deleted: number } | null };
  assert.equal(lastCron?.deleted, 7);
  assert.equal(await totalViews(), before);
});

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
    ["path with a query string", withEvent({ path: "/?email=x@example.test" }), 400],
    ["path with a fragment", withSession({ entryPath: "/#top" }), 400],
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

/** A stored session, to which chunks can be added. */
async function newSession() {
  const batch = makeBatch();
  assert.equal((await postBatch(batch)).status, 204);
  return { id: batch.session.id, pageview: batch.events[0].id };
}

const replayTotals = (sessionId: string) =>
  query("SELECT replay_bytes AS bytes, replay_chunks AS chunks FROM sessions WHERE id = ?", sessionId)[0];
const dailyTotals = () =>
  query("SELECT day, replay_bytes AS bytes, replay_chunks AS chunks FROM usage_daily");

test("replay chunks are stored byte for byte, and counted", async () => {
  const { id, pageview } = await newSession();
  const chunk = gzipSync(randomBytes(200_000));
  const last = '[{"type":4}]';
  assert.equal((await postChunk(`${id}/${pageview}/0?enc=gz`, chunk)).status, 204);
  assert.equal((await postChunk(`${id}/${pageview}/12?enc=json`, last)).status, 204);

  assert.deepEqual(storedFiles(`replays/sample/${id}/`), [
    { key: `replays/sample/${id}/${pageview}/00000.gz`, body: chunk },
    { key: `replays/sample/${id}/${pageview}/00012.json`, body: Buffer.from(last) },
  ]);
  const totals = { bytes: chunk.byteLength + last.length, chunks: 2 };
  assert.deepEqual(replayTotals(id), totals);
  assert.deepEqual(dailyTotals(), [{ day: new Date().toISOString().slice(0, 10), ...totals }]);
});

test("a refused chunk is neither stored nor counted", async () => {
  const { id, pageview } = await newSession();
  const other = { key: OTHER_SITE.key, origin: OTHER_SITE.origin };
  const good = `${id}/${pageview}/0?enc=gz`;
  const files = storedFiles("replays/").length;
  const before = dailyTotals();
  const cases: [string, Promise<Response>, number][] = [
    ["unknown session", postChunk(`${newId()}/${pageview}/0?enc=gz`, "x"), 404],
    ["another site's session", postChunk(good, "x", other), 404],
    ["unknown site", postChunk(good, "x", { ...other, key: "nobody" }), 404],
    ["wrong origin", postChunk(good, "x", { ...other, key: "sample-site" }), 403],
    ["no encoding", postChunk(`${id}/${pageview}/0`, "x"), 400],
    ["unknown encoding", postChunk(`${id}/${pageview}/0?enc=br`, "x"), 400],
    ["bad session ID", postChunk(`abc/${pageview}/0?enc=gz`, "x"), 400],
    ["bad page view ID", postChunk(`${id}/abc/0?enc=gz`, "x"), 400],
    ["bad number", postChunk(`${id}/${pageview}/-1?enc=gz`, "x"), 400],
    ["empty", postChunk(good, ""), 413],
  ];
  for (const [name, response, status] of cases) assert.equal((await response).status, status, name);
  const path = `/v1/replay/sample-site/${id}/${pageview}/0?enc=gz`;
  assert.equal(await postDeclaring(path, 5_000_001, { origin: "http://localhost:3004" }), 413);

  assert.equal(storedFiles("replays/").length, files);
  assert.deepEqual(replayTotals(id), { bytes: 0, chunks: 0 });
  assert.deepEqual(dailyTotals(), before);
});

test("each cap can be filled exactly, then stops replay without a trace", async () => {
  const today = dailyTotals()[0].bytes as number;
  const caps: [string, (sessionId: string) => void][] = [
    ["session", (id) => execute("UPDATE sessions SET replay_bytes = 20000000 - 100 WHERE id = ?", id)],
    ["daily", () => execute("UPDATE usage_daily SET replay_bytes = 300000000 - 100")],
  ];
  for (const [name, nearlyFill] of caps) {
    const { id, pageview } = await newSession();
    nearlyFill(id);
    const [session, daily] = [replayTotals(id), dailyTotals()[0]];
    const add = (seq: number, size: number) => postChunk(`${id}/${pageview}/${seq}?enc=gz`, "x".repeat(size));

    assert.equal((await add(0, 101)).status, 413, `${name}: over`);
    assert.deepEqual([replayTotals(id), dailyTotals()[0]], [session, daily], `${name}: nothing counted`);
    assert.deepEqual(storedFiles(`replays/sample/${id}/`), [], `${name}: nothing stored`);

    assert.equal((await add(1, 100)).status, 204, `${name}: exactly full`);
    assert.equal((await add(2, 1)).status, 413, `${name}: full`);
    assert.equal(storedFiles(`replays/sample/${id}/`).length, 1, name);

    // Statistics continue.
    assert.equal((await postBatch(makeBatch())).status, 204, name);
    execute("UPDATE usage_daily SET replay_bytes = ?", today);
  }
});

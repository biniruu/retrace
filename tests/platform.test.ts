import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { gunzipSync, gzipSync } from "node:zlib";
import { DASHBOARD, INGEST, makeRows, type Platform, postDeclaring, postEvents, postProbe, query, startPlatform } from "./harness.ts";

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
  assert.deepEqual(query("SELECT * FROM sites"), [{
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
  assert.equal((await postEvents(rows)).status, 204);
  assert.equal((await postEvents(rows)).status, 204);
  assert.equal(await totalViews(), 50);
});

test("ingest probes need the token", async () => {
  const body = JSON.stringify(makeRows(1));
  assert.equal((await fetch(`${INGEST}/probe/events`, { method: "POST", body })).status, 401);
  assert.equal((await postProbe("events", body, "wrong")).status, 401);
  assert.equal((await postProbe("chunk/refused", body, "")).status, 401);
});

test("ingest rejects bad event batches", async () => {
  assert.equal((await postEvents([{ id: "x" }])).status, 400);
  assert.equal((await postEvents([])).status, 400);
  const broken = await postProbe("events", "{");
  assert.equal(broken.status, 400);
  assert.equal(await postDeclaring("events", 70_000), 413);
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
  assert.equal(await postDeclaring("chunk/too-big", 5 * 1024 * 1024 + 1), 413);
  assert.equal((await api("/api/object?key=too-big", await platform.token())).status, 404);
});

test("the cron deletes only rows past retention", async () => {
  const before = await totalViews();
  assert.equal((await postEvents(makeRows(7, () => 400))).status, 204);
  const run = await fetch(`${INGEST}/cdn-cgi/local/scheduled`);
  assert.equal(run.status, 200, await run.text());

  const res = await api("/api/probe", await platform.token());
  const { lastCron } = (await res.json()) as { lastCron: { deleted: number } | null };
  assert.equal(lastCron?.deleted, 7);
  assert.equal(await totalViews(), before);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { eventsOf, execute, makeBatch, newId, postBatch, postChunk, query, storedFiles, VISIT_TABLES } from "../harness.ts";
import { changeApi, getApi, newSession, recent } from "./platform.ts";

/** A session with a row in every table and a stored chunk. */
async function fullSession(visitorId: string | null = null) {
  const batch = makeBatch();
  const [pageview] = batch.events;
  const { click, move, custom } = eventsOf(pageview.id);
  assert.equal((await postBatch({ ...batch, session: { ...batch.session, visitorId }, events: [pageview, click, move, custom] })).status, 204);
  assert.equal((await postChunk(`${batch.session.id}/${pageview.id}/0?enc=json`, "[]")).status, 204);
  return { id: batch.session.id, pageview: pageview.id };
}

/** Which tables, and the bucket, hold anything of a session. */
const placesOf = ({ id, pageview }: { id: string; pageview: string }) => [
  ...VISIT_TABLES.filter((table) => query(`SELECT * FROM ${table}`).some((row) => Object.values(row).some((value) => value === id || value === pageview))),
  ...(storedFiles(`replays/sample/${id}/`).length > 0 ? ["files"] : []),
];

test("a session's details hold its pages, signals, events and chunks", async () => {
  const batch = makeBatch();
  const { id } = batch.session;
  const [pageview] = batch.events;
  const { click, custom } = eventsOf(pageview.id);
  const plain = { ...eventsOf(pageview.id).click, isRage: false };
  await postBatch({ ...batch, events: [pageview, click, plain, custom] });
  await postChunk(`${id}/${pageview.id}/0?enc=json`, "[]");
  const details = (await (await getApi(`/api/sessions/${id}`)).json()) as Record<string, unknown>;
  assert.deepEqual(details.pageviews, [{ id: pageview.id, path: "/", startedAt: pageview.startedAt, activeMs: 0 }]);
  assert.deepEqual(details.clicks, [{ ts: click.ts, selector: "#tip-button", isRage: 1, isDead: 0 }]);
  assert.deepEqual(details.events, [{ ts: custom.ts, name: "signup", props: '{"plan":"free"}' }]);
  assert.deepEqual(details.chunks, [{ pageviewId: pageview.id, seq: 0 }]);
  assert.deepEqual(Object.keys(details), ["session", "pageviews", "clicks", "events", "chunks"]);
});

test("the sessions before and after one respect the filters", async () => {
  const now = Date.now() - 86_400_000;
  const add = (at: number, device: string, chunks = 1) => {
    const id = newId();
    execute(`INSERT INTO sessions (id, site_id, started_at, last_seen_at, local_day, entry_path, exit_path, device, replay_chunks)
      VALUES (?, 'neighbors', ?, ?, ?, '/', '/', ?, ?)`, id, at, at, new Date(at).toISOString().slice(0, 10), device, chunks);
    return id;
  };
  const ids = [add(now, "mobile"), add(now + 1, "desktop"), add(now + 1, "mobile"), add(now + 2, "mobile", 0), add(now + 3, "mobile")];
  const neighbors = async (id: string, filter = "") => (await getApi(`/api/sessions/${id}/neighbors?${recent("neighbors")}${filter}`)).json();
  // Two share a moment, so the ID decides which comes first.
  const [low, high] = [ids[1], ids[2]].sort();
  assert.deepEqual(await neighbors(ids[0]), { newer: low, older: null });
  assert.deepEqual(await neighbors(low), { newer: high, older: ids[0] });
  assert.deepEqual(await neighbors(high), { newer: ids[4], older: low });
  assert.deepEqual(await neighbors(ids[4]), { newer: null, older: high });
  assert.deepEqual(await neighbors(ids[4], "&device=mobile"), { newer: null, older: ids[2] });
  assert.deepEqual(await neighbors(ids[2], "&device=mobile"), { newer: ids[4], older: ids[0] });
});

test("deleting a session leaves nothing of it, and nothing else is touched", async () => {
  const [gone, kept] = [await fullSession(), await fullSession()];
  assert.deepEqual(placesOf(gone), [...VISIT_TABLES, "files"]);
  assert.equal((await changeApi("DELETE", `/api/sessions/${gone.id}`)).status, 204);
  assert.deepEqual(placesOf(gone), []);
  assert.deepEqual(placesOf(kept), [...VISIT_TABLES, "files"]);
  assert.equal((await changeApi("DELETE", `/api/sessions/${gone.id}`)).status, 404);
  assert.equal((await postChunk(`${gone.id}/${gone.pageview}/1?enc=json`, "[]")).status, 404);
});

test("deleting a visitor takes all of their sessions, in several rounds", async () => {
  const visitor = newId();
  const other = await fullSession(newId());
  const theirs = [];
  for (let i = 0; i < 10; i++) theirs.push(await fullSession(visitor));
  const remove = async () => (await changeApi("DELETE", `/api/visitors/${visitor}`)).json();
  assert.deepEqual(await remove(), { deleted: 8, left: 2 });
  assert.deepEqual(await remove(), { deleted: 2, left: 0 });
  assert.deepEqual(await remove(), { deleted: 0, left: 0 });
  assert.deepEqual(theirs.flatMap(placesOf), []);
  assert.deepEqual(placesOf(other), [...VISIT_TABLES, "files"]);
  assert.equal((await getApi(`/api/sessions/${(await newSession()).id}`)).status, 200);
});

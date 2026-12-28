import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { execute, makeBatch, newId, OTHER_SITE, postBatch, postChunk, postDeclaring, query, storedFiles } from "../harness.ts";
import { newSession } from "./platform.ts";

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

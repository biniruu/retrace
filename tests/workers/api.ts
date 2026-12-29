import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { execute, newId, postChunk, query } from "../harness.ts";
import { getApi, newSession, recent } from "./platform.ts";

test("the dashboard lists sessions, newest first, and only recent ones", async () => {
  const older = await newSession();
  const expired = await newSession();
  const newer = await newSession();
  execute("UPDATE sessions SET started_at = started_at - 60000 WHERE id = ?", older.id);
  execute("UPDATE sessions SET started_at = started_at - 31 * 86400000 WHERE id = ?", expired.id);
  execute("UPDATE sessions SET started_at = started_at + 60000 WHERE id = ?", newer.id);
  await postChunk(`${newer.id}/${newer.pageview}/0?enc=json`, "[]");

  const res = await getApi(`/api/sessions?${recent()}`);
  assert.equal(res.headers.get("cache-control"), "private, no-store");
  const { sessions } = (await res.json()) as { sessions: { id: string; startedAt: number }[] };
  const ids = sessions.map((session) => session.id);
  assert.ok(ids.indexOf(newer.id) < ids.indexOf(older.id));
  assert.ok(ids.includes(older.id) && !ids.includes(expired.id));
  const [{ started_at: startedAt, country }] = query("SELECT started_at, country FROM sessions WHERE id = ?", newer.id);
  assert.deepEqual(sessions[0], {
    id: newer.id, startedAt, country, device: "desktop", entryPath: "/", referrer: null, isReturning: 0,
    pageviews: 1, activeMs: 0, rage: 0, dead: 0, quick: 0, chunks: 1,
  });
});

test("the dashboard returns each chunk of a session byte for byte", async () => {
  const { id, pageview } = await newSession();
  const chunk = gzipSync(randomBytes(200_000));
  await postChunk(`${id}/${pageview}/0?enc=gz`, chunk);
  await postChunk(`${id}/${pageview}/10?enc=json`, "[1]");

  const list = await getApi(`/api/sessions/${id}`);
  const { chunks } = (await list.json()) as { chunks: unknown };
  assert.deepEqual(chunks, [{ pageviewId: pageview, seq: 0 }, { pageviewId: pageview, seq: 10 }]);

  const gz = await getApi(`/api/sessions/${id}/chunks/${pageview}/0`);
  assert.equal(gz.headers.get("content-type"), "application/gzip");
  assert.equal(gz.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await gz.arrayBuffer()), chunk);
  const json = await getApi(`/api/sessions/${id}/chunks/${pageview}/10`);
  assert.equal(json.headers.get("content-type"), "application/json");
  assert.equal(await json.text(), "[1]");

  for (const path of [`${pageview}/1`, `${pageview}/-1`, `${pageview}/0x0`, `${newId()}/0`, "abc/0"]) {
    assert.equal((await getApi(`/api/sessions/${id}/chunks/${path}`)).status, 404, path);
  }
});

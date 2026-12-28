import assert from "node:assert/strict";
import { test } from "node:test";
import { eventsOf, INGEST, makeBatch, OTHER_SITE, postBatch, postChunk, query, SAMPLE, storedFiles } from "../harness.ts";

const forget = (body: unknown, origin = SAMPLE) =>
  fetch(`${INGEST}/v1/forget`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "text/plain", origin } });

/** A stored visit with a row in every table and two files. */
async function fullVisit() {
  const batch = makeBatch();
  const [pageview] = batch.events;
  const { click, move, custom } = eventsOf(pageview.id);
  assert.equal((await postBatch({ ...batch, events: [pageview, click, move, custom] })).status, 204);
  for (const seq of [0, 1]) assert.equal((await postChunk(`${batch.session.id}/${pageview.id}/${seq}?enc=json`, "[]")).status, 204);
  return { id: batch.session.id, pageview: pageview.id };
}

/** Everything stored about a visit, in any table or file. */
function traces({ id, pageview }: { id: string; pageview: string }) {
  const tables = query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((table) => table.name);
  const rows = tables.flatMap((table) => query(`SELECT * FROM "${table}"`).map((row) => `${table}: ${JSON.stringify(row)}`));
  const keys = storedFiles("").map((file) => file.key);
  return [...rows, ...keys].filter((text) => text.includes(id) || text.includes(pageview));
}

test("forgetting a session deletes its rows and files, and nothing else", async () => {
  const [mine, other] = [await fullVisit(), await fullVisit()];
  const before = traces(other);
  assert.equal(before.length, 7);
  assert.equal(traces(mine).length, 7);

  assert.equal((await forget({ site: "sample-site", session: mine.id })).status, 204);
  assert.deepEqual(traces(mine), []);
  assert.deepEqual(traces(other), before);

  // Asking again is harmless, and a late chunk is refused.
  assert.equal((await forget({ site: "sample-site", session: mine.id })).status, 204);
  assert.equal((await postChunk(`${mine.id}/${mine.pageview}/2?enc=json`, "[]")).status, 404);
  assert.deepEqual(traces(mine), []);
});

test("a wrong request to forget deletes nothing", async () => {
  const visit = await fullVisit();
  const before = traces(visit);
  for (const [name, response, status] of [
    ["another site", forget({ site: OTHER_SITE.key, session: visit.id }, OTHER_SITE.origin), 204],
    ["wrong origin", forget({ site: "sample-site", session: visit.id }, "https://evil.example"), 403],
    ["unknown site", forget({ site: "nobody", session: visit.id }), 404],
    ["part of an ID", forget({ site: "sample-site", session: visit.id.slice(0, 8) }), 400],
    ["no session", forget({ site: "sample-site" }), 400],
    ["nothing", forget(null), 400],
  ] as const) assert.equal((await response).status, status, name);
  assert.deepEqual(traces(visit), before);
});

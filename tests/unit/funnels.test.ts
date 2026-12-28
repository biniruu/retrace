import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { funnelCountsSql, funnelSql, type FunnelStep, parseFunnel, stoppedAfter } from "../../packages/shared/src/index.ts";

const page = (path: string): FunnelStep => ({ type: "page", path });
const event = (name: string, source: "code" | "click" = "code"): FunnelStep => ({ type: "event", source, name });

/** Sessions as lists of what happened, one second after the other: a path, `event:name` or `click:name`. */
function open(sessions: Record<string, string[]>) {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE sessions (id TEXT, device TEXT, referrer_host TEXT);
    CREATE TABLE pageviews (session_id TEXT, path TEXT, started_at INTEGER);
    CREATE TABLE events (session_id TEXT, name TEXT, source TEXT, ts INTEGER);`);
  for (const [id, actions] of Object.entries(sessions)) {
    db.prepare("INSERT INTO sessions VALUES (?, ?, NULL)").run(id, id.startsWith("m") ? "mobile" : "desktop");
    actions.forEach((action, i) => {
      const [kind, name] = action.split(":");
      if (name) db.prepare("INSERT INTO events VALUES (?, ?, ?, ?)").run(id, name, kind === "click" ? "click" : "code", (i + 1) * 1000);
      else db.prepare("INSERT INTO pageviews VALUES (?, ?, ?)").run(id, action, (i + 1) * 1000);
    });
  }
  return db;
}
const everyone = { sql: "id <> ?", values: ["nobody"] };

/** How many sessions reach each step. */
function countsOf(sessions: Record<string, string[]>, steps: FunnelStep[]) {
  const { sql, values } = funnelCountsSql(steps, everyone);
  const rows = open(sessions).prepare(sql).all(...values).filter((row) => row.kind === "all");
  return steps.map((_, i) => rows.find((row) => row.step === i + 1)?.sessions ?? 0);
}

test("steps must be in order, with anything in between", () => {
  const steps = [page("/a"), page("/b"), page("/c")];
  assert.deepEqual(countsOf({ s: ["/a", "/b", "/c"] }, steps), [1, 1, 1]);
  assert.deepEqual(countsOf({ s: ["/x", "/a", "/x", "event:y", "/b", "/a", "/c", "/x"] }, steps), [1, 1, 1]);
  assert.deepEqual(countsOf({ s: ["/c", "/b", "/a"] }, steps), [1, 0, 0]);
  assert.deepEqual(countsOf({ s: ["/b", "/c", "/a", "/b"] }, steps), [1, 1, 0]);
  // Without the first step, nothing counts.
  assert.deepEqual(countsOf({ s: ["/b", "/c"] }, steps), [0, 0, 0]);
  // The step after a missing one does not count either.
  assert.deepEqual(countsOf({ s: ["/a", "/c"] }, steps), [1, 0, 0]);
});

test("a repeated step needs a second time", () => {
  assert.deepEqual(countsOf({ once: ["/a", "/b"], twice: ["/a", "/b", "/a"] }, [page("/a"), page("/a")]), [2, 1]);
  assert.deepEqual(countsOf({ s: ["event:x", "event:x"] }, [event("x"), event("x"), event("x")]), [1, 1, 0]);
});

test("wildcards, and events by where they came from", () => {
  const visits = { a: ["/blog/ferns", "event:buy"], b: ["/blog/", "click:buy"], c: ["/blog", "event:buy"], d: ["/shop/blog/x", "event:buy"] };
  assert.deepEqual(countsOf(visits, [page("/blog/*"), event("buy")]), [2, 1]);
  assert.deepEqual(countsOf(visits, [page("/blog/*"), event("buy", "click")]), [2, 1]);
  assert.deepEqual(countsOf(visits, [page("*"), event("buy")]), [4, 3]);
});

test("sessions that stop at each step are told apart", () => {
  const steps = [page("/a"), event("x"), page("/b"), page("/c")];
  const db = open({ none: ["/c"], s1: ["/a", "/b"], s2: ["/a", "event:x"], s3: ["/a", "event:x", "/b"], s4: ["/a", "event:x", "/b", "/c"] });
  const { sql, values } = funnelSql(steps, everyone);
  for (const step of [1, 2, 3]) {
    assert.deepEqual(db.prepare(`WITH ${sql} SELECT id FROM reached WHERE ${stoppedAfter(step)}`).all(...values).map((row) => row.id), [`s${step}`]);
  }
});

test("the median time is from the step before, for all and for each group", () => {
  const db = open({ d1: ["/a", "/b"], d2: ["/a", "/x", "/x", "/b"], m1: ["/a", "/x", "/x", "/x", "/x", "/b"], m2: ["/a"] });
  const { sql, values } = funnelCountsSql([page("/a"), page("/b")], everyone);
  const rows = db.prepare(sql).all(...values).map((row) => [row.kind, row.name, row.step, row.sessions, row.medianMs]);
  assert.deepEqual(rows, [
    ["all", null, 1, 4, 0], ["all", null, 2, 3, 3000],
    ["device", "desktop", 1, 2, 0], ["device", "desktop", 2, 2, 2000],
    ["device", "mobile", 1, 2, 0], ["device", "mobile", 2, 1, 5000],
    ["referrer", null, 1, 4, 0], ["referrer", null, 2, 3, 3000],
  ]);
});

test("a funnel has a name and 2 to 8 valid steps", () => {
  const steps = [page("/a"), event("x")];
  assert.deepEqual(parseFunnel({ name: "Buy", steps: [{ ...steps[0], more: 1 }, steps[1]], more: 1 }), { name: "Buy", steps });
  assert.ok(parseFunnel({ name: "Buy", steps: Array(8).fill(steps[0]) }));
  for (const wrong of [
    { name: "", steps }, { name: "Buy" }, { name: "Buy", steps: [steps[0]] }, { name: "Buy", steps: Array(9).fill(steps[0]) },
    { name: "Buy", steps: [steps[0], page("a")] }, { name: "Buy", steps: [steps[0], page("/a/*/*")] },
    { name: "Buy", steps: [steps[0], { type: "event", name: "x", source: "other" }] }, { name: "Buy", steps: [steps[0], null] },
  ]) assert.equal(parseFunnel(wrong), null, JSON.stringify(wrong).slice(0, 80));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { joinChunks, marksOf, type ReplayEvent } from "../../apps/dashboard/app/replay/timeline.ts";

const view = { startedAt: 1000 };
const META = 4, SNAPSHOT = 2, CHANGE = 3;
const event = (type: number, timestamp: number): ReplayEvent => ({ type, timestamp, data: {} });
const first = [event(META, 1100), event(SNAPSHOT, 1101), event(CHANGE, 2000)];
const second = [event(CHANGE, 11_000), event(CHANGE, 12_000)];
const third = [event(CHANGE, 21_000)];

test("chunks are joined in order, without a gap", () => {
  const { events, gaps } = joinChunks(view, [{ seq: 0, events: first }, { seq: 1, events: second }, { seq: 2, events: third }], 30_000);
  assert.deepEqual(events, [...first, ...second, ...third]);
  assert.deepEqual(gaps, []);
});

test("a chunk that is gone or unreadable leaves a gap, and the rest is kept", () => {
  for (const chunks of [
    [{ seq: 0, events: first }, { seq: 2, events: third }],
    [{ seq: 0, events: first }, { seq: 1, events: null }, { seq: 2, events: third }],
  ]) {
    assert.deepEqual(joinChunks(view, chunks), { events: [...first, ...third], gaps: [{ from: 2000, to: 21_000 }] });
  }
});

test("nothing is shown before a page's first snapshot", () => {
  const again = [event(CHANGE, 22_000), event(META, 23_000), event(SNAPSHOT, 23_001)];
  const { events, gaps } = joinChunks(view, [{ seq: 1, events: second }, { seq: 2, events: again }]);
  assert.deepEqual(events, again.slice(1));
  assert.deepEqual(gaps, [{ from: 1000, to: 23_000 }]);
});

test("a page without a recording is a gap until the next page, unless it was open only briefly", () => {
  assert.deepEqual(joinChunks(view, [], 9000), { events: [], gaps: [{ from: 1000, to: 9000 }] });
  assert.deepEqual(joinChunks(view, [], 1800).gaps, []);
  assert.deepEqual(joinChunks(view, []).gaps, []);
  assert.deepEqual(joinChunks(view, [{ seq: 0, events: first }, { seq: 1, events: null }], 9000).gaps, [{ from: 2000, to: 9000 }]);
});

test("what belongs to the next page's time is left out", () => {
  assert.deepEqual(joinChunks(view, [{ seq: 0, events: [...first, event(CHANGE, 5001)] }], 5000).events, first);
});

test("marks are in order of time, and a click can be two of them", () => {
  const page = (path: string, startedAt: number, activeMs = 100) => ({ id: path, path, startedAt, activeMs });
  const marks = marksOf({
    pageviews: [page("/a", 1), page("/b", 10), page("/a", 20)],
    clicks: [{ ts: 5, selector: "#x", isRage: 1, isDead: 1 }],
    events: [{ ts: 7, name: "signup", props: '{"plan":"free"}' }, { ts: 8, name: "menu", props: null }],
  });
  assert.deepEqual(marks.map(({ kind, at, label }) => [kind, at, label]), [
    ["page", 1, "/a"], ["rage", 5, "#x"], ["dead", 5, "#x"], ["event", 7, 'signup {"plan":"free"}'], ["event", 8, "menu"],
    ["page", 10, "/b"], ["page", 20, "/a"], ["quick", 20, "/a"],
  ]);
});

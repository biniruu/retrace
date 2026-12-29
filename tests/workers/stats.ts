import assert from "node:assert/strict";
import { test } from "node:test";
import { addCounted, COUNTED, COUNTED_WEST, day, EXPECTED } from "../fixtures/counted.ts";
import { execute } from "../harness.ts";
import { getApi } from "./platform.ts";

const period = (site: string, from = day(6), to = day(0)) => `site=${site}&from=${from}&to=${to}`;
const getStats = async (range: string) => {
  const res = await getApi(`/api/stats?${range}`);
  assert.equal(res.status, 200);
  return res.json() as Promise<{ current: object; previous: object; days: { visits: number }[]; tables: Record<string, { name: string | null; count: number }[]> }>;
};

test("every figure of the overview is the one counted by hand", async () => {
  addCounted(execute);
  const { current, previous, days, tables } = await getStats(period(COUNTED));
  assert.deepEqual(current, EXPECTED.current);
  assert.deepEqual(previous, EXPECTED.previous);
  assert.deepEqual(days, EXPECTED.days);
  for (const [name, rows] of Object.entries(EXPECTED.tables)) {
    assert.deepEqual(tables[name].map((row) => [row.name, row.count]), rows, name);
  }
  assert.deepEqual(Object.keys(tables).sort(), Object.keys(EXPECTED.tables).sort());
});

test("events are counted by name and source", async () => {
  const { events } = (await (await getApi(`/api/events?${period(COUNTED)}`)).json()) as { events: unknown };
  assert.deepEqual(events, EXPECTED.events);
});

test("a day is one in the time zone of the site", async () => {
  const visits = async (site: string, on: string) => (await getStats(period(site, on, on))).days.map((row) => row.visits);
  // The same moment is in two dates.
  assert.deepEqual(await visits(COUNTED_WEST, day(1)), [1]);
  assert.deepEqual(await visits(COUNTED_WEST, day(0)), [0]);
  assert.deepEqual(await visits(COUNTED, day(0)), [3]);
});

test("dates without visits have figures of zero, or none", async () => {
  const { current, tables } = await getStats(period("nothing"));
  assert.deepEqual(current, { views: 0, visits: 0, anonymous: 0, sessions: 0, visitors: 0, identified: 0, returning: 0, bounces: 0, medianActiveMs: null });
  assert.ok(Object.values(tables).every((rows) => rows.length === 0));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { shareReaching } from "../../packages/shared/src/index.ts";

test("page views at 25, 50 and 100 percent give the expected curve", () => {
  const depths = [{ pct: 25, views: 2 }, { pct: 50, views: 1 }, { pct: 100, views: 1 }];
  const expected: [number, number][] = [[0, 1], [10, 1], [25, 1], [26, 0.5], [50, 0.5], [51, 0.25], [100, 0.25]];
  for (const [pct, share] of expected) assert.equal(shareReaching(depths, pct), share, `${pct}%`);
  assert.equal(shareReaching([], 10), 0);
});

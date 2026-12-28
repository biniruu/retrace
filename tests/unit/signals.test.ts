import assert from "node:assert/strict";
import { test } from "node:test";
import { QUICK_BACK_MS, quickBacks, RAGE_MS, RAGE_PX, rageDetector } from "../../packages/shared/src/index.ts";

/** Which of these clicks are reported, each given as x and time. */
const reported = (...clicks: [x: number, ts: number][]) => {
  const isRage = rageDetector();
  return clicks.map(([x, ts]) => isRage({ x, y: 10, ts }));
};

test("four clicks within two seconds are a rage click, and three are not", () => {
  assert.deepEqual(reported([0, 0], [0, 100], [0, 200]), [false, false, false]);
  assert.deepEqual(reported([0, 0], [0, 100], [0, 200], [0, RAGE_MS]), [false, false, false, true]);
  assert.deepEqual(reported([0, 0], [0, 100], [0, 200], [0, RAGE_MS + 1]), [false, false, false, false]);
});

test("the clicks have to be close together", () => {
  assert.equal(reported([0, 0], [0, 1], [0, 2], [RAGE_PX, 3])[3], true);
  assert.equal(reported([0, 0], [0, 1], [0, 2], [RAGE_PX + 1, 3])[3], false);
});

test("a burst counts once, and the next one again", () => {
  const long = Array.from({ length: 10 }, (_, i): [number, number] => [0, i * 300]);
  assert.equal(reported(...long).filter(Boolean).length, 1);
  const later = long.map(([x, ts]): [number, number] => [x, ts + 10_000]);
  assert.equal(reported(...long, ...later).filter(Boolean).length, 2);
});

test("a quick back is a short look at another page", () => {
  const visit = (...pages: [string, number][]) => quickBacks(pages.map(([path, activeMs], i) => ({ path, activeMs, i }))).map(({ i }) => i);
  assert.deepEqual(visit(["/a", 0], ["/b", QUICK_BACK_MS - 1], ["/a", 0]), [2]);
  assert.deepEqual(visit(["/a", 0], ["/b", QUICK_BACK_MS], ["/a", 0]), []);
  assert.deepEqual(visit(["/a", 0], ["/a", 0], ["/a", 0]), []);
  assert.deepEqual(visit(["/a", 0], ["/b", 0], ["/c", 0], ["/a", 0]), []);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, countDays, dayIn, isDay, momentsAround } from "../../packages/shared/src/index.ts";

test("days are real dates", () => {
  for (const day of ["2026-01-31", "2028-02-29"]) assert.ok(isDay(day), day);
  for (const day of ["2026-02-30", "2027-02-29", "2026-1-1", "", null, 20260101]) assert.ok(!isDay(day), String(day));
});

test("days are counted across months, years and clock changes", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2026-03-30", -2), "2026-03-28");
  assert.equal(countDays("2026-03-28", "2026-03-30"), 3);
  assert.equal(countDays("2026-05-05", "2026-05-05"), 1);
});

test("the date depends on the place, and a range of moments covers every place", () => {
  const ms = Date.parse("2026-06-30T23:30:00Z");
  assert.equal(dayIn("Asia/Seoul", ms), "2026-07-01");
  assert.equal(dayIn("America/New_York", ms), "2026-06-30");
  const { start, end } = momentsAround("2026-06-30", "2026-06-30");
  for (const zone of ["Pacific/Kiritimati", "Etc/GMT+12", "UTC"]) {
    assert.ok(dayIn(zone, start - 1) < "2026-06-30" && dayIn(zone, end) > "2026-06-30", zone);
  }
});

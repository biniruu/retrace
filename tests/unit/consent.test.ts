import assert from "node:assert/strict";
import { test } from "node:test";
import { textOn } from "../../packages/tracker/src/banner.ts";
import { type Choice, rulesFor, type Rules } from "../../packages/tracker/src/consent.ts";
import type { ConsentMode } from "../../packages/shared/src/index.ts";

const rules = (collect: Rules["collect"], visitorId = false, showBanner = false): Rules => ({ collect, visitorId, showBanner });

// SPEC.md section 5: before a choice, after accept, after decline.
const TABLE: Record<ConsentMode, Record<"none" | "accept" | "decline", Rules>> = {
  record: { none: rules("everything", false, true), accept: rules("everything", true), decline: rules("nothing") },
  split: { none: rules("counts", false, true), accept: rules("everything", true), decline: rules("counts") },
  consent: { none: rules("nothing", false, true), accept: rules("everything", true), decline: rules("nothing") },
};

test("each mode and choice allows what the table says", () => {
  for (const [mode, row] of Object.entries(TABLE)) {
    for (const [choice, expected] of Object.entries(row)) {
      assert.deepEqual(rulesFor(mode as ConsentMode, choice === "none" ? null : (choice as Choice), false), expected, `${mode}, ${choice}`);
    }
  }
});

test("Global Privacy Control is a decline in every mode, whatever was chosen before", () => {
  for (const [mode, row] of Object.entries(TABLE)) {
    for (const choice of [null, "accept", "decline"] as const) {
      assert.deepEqual(rulesFor(mode as ConsentMode, choice, true), row.decline, `${mode}, ${choice}`);
    }
  }
});

test("text on the banner's buttons stands out from any color", () => {
  const light = (hex: number) => (hex / 255 <= 0.04045 ? hex / 255 / 12.92 : ((hex / 255 + 0.055) / 1.055) ** 2.4);
  for (let r = 0; r < 256; r += 15) for (let g = 0; g < 256; g += 15) for (let b = 0; b < 256; b += 15) {
    const color = `#${[r, g, b].map((part) => part.toString(16).padStart(2, "0")).join("")}`;
    const luminance = 0.2126 * light(r) + 0.7152 * light(g) + 0.0722 * light(b);
    const contrast = textOn(color) === "#fff" ? 1.05 / (luminance + 0.05) : (luminance + 0.05) / 0.05;
    assert.ok(contrast >= 4.5, `${color}: ${contrast}`);
  }
});

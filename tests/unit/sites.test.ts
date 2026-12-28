import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultBanner, parseSettings, readSettings, settingsValues, wrongSettings } from "../../packages/shared/src/index.ts";

const settings = {
  name: "Garden", origins: ["https://garden.example"], timezone: "Asia/Seoul", consentMode: "split",
  banner: defaultBanner("split"), maskSelectors: [".name"], blockSelectors: [], allowedParams: ["page"],
};

test("valid settings are kept without unknown fields", () => {
  assert.deepEqual(parseSettings({ ...settings, id: 1, banner: { ...settings.banner, extra: 1 } }), settings);
  assert.deepEqual(parseSettings({ ...settings, banner: null }), { ...settings, banner: null });
});

test("wrong settings are named", () => {
  const cases: [string, unknown[]][] = [
    ["name", ["", 1, "a".repeat(101)]],
    ["origins", [[], ["garden.example"], ["https://garden.example/"], ["ftp://garden.example"], ["https://GARDEN.example"], "https://garden.example"]],
    ["timezone", ["Nowhere/Town", "+09:00", "", undefined]],
    ["consentMode", ["always", null]],
    ["banner", [{}, { ...settings.banner, policyUrl: "javascript:alert(1)" }, { ...settings.banner, color: "red" }, { ...settings.banner, position: "top" }]],
    ["maskSelectors", [[""], [1], null]],
    ["blockSelectors", [["a".repeat(1001)]]],
    ["allowedParams", [Array(51).fill("a")]],
  ];
  for (const [name, values] of cases) {
    for (const value of values) {
      assert.deepEqual(wrongSettings({ ...settings, [name]: value }), [name], `${name}: ${JSON.stringify(value)}`);
      assert.equal(parseSettings({ ...settings, [name]: value }), null);
    }
  }
});

test("settings survive being stored in a row", () => {
  const parsed = parseSettings(settings)!;
  const [name, origins, timezone, consent_mode, banner, mask_selectors, block_selectors, allowed_params] =
    settingsValues(parsed) as string[];
  assert.deepEqual(readSettings({
    name, origins, timezone, consent_mode: consent_mode as "split", banner, mask_selectors, block_selectors, allowed_params,
  }), settings);
});

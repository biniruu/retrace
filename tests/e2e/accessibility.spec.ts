import type { Locator, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { COUNTED, day } from "../fixtures/counted.ts";
import { newId, query } from "../harness.ts";
import { expect, leave, leaveOnce, recordedVisit, test } from "./visit.ts";

const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const DATES = `range=custom&from=${day(6)}&to=${day(0)}`;

type Result = { id: string; nodes: { target: string[]; failureSummary: string }[] };

/** What axe finds wrong with a page, by WCAG 2.2 AA and its own best practices. */
async function problemsOf(page: Page): Promise<string[]> {
  await expect(page.locator("main")).not.toContainText("Loading");
  await page.evaluate(AXE);
  return page.evaluate(async () => {
    const { axe } = window as unknown as { axe: { run(context: object, options: object): Promise<{ violations: Result[] }> } };
    // What is inside a recorded page is up to the tracked site.
    const { violations } = await axe.run({ exclude: ["iframe"] }, { iframes: false, rules: { "target-size": { enabled: true } } });
    return violations.flatMap(({ id, nodes }) => nodes.map((node) => `${id} at ${node.target.join(" ")}: ${node.failureSummary}`));
  });
}

/** Every page, and what to open on it first. */
const STATES: [name: string, path: string, prepare?: (page: Page) => Promise<unknown>][] = [
  ["the overview", `/?site=${COUNTED}&${DATES}`, (page) => page.getByText("Show as a table").click()],
  ["the overview without visits", "/?site=other"],
  ["the recordings", `/recordings?site=${COUNTED}&${DATES}`, (page) => page.getByText("Filters", { exact: true }).click()],
  ["the clicks", "/heatmaps?site=sample&path=/&device=desktop&view=clicks"],
  ["the movement", "/heatmaps?site=sample&path=/&device=desktop&view=moves"],
  ["the scrolling", "/heatmaps?site=sample&path=/&device=desktop&view=scroll"],
  ["the events", `/events?site=${COUNTED}&${DATES}`],
  ["a new click event", "/events?site=sample", (page) => page.getByRole("button", { name: "Create a click event" }).click()],
  ["the funnels", `/funnels?site=${COUNTED}&${DATES}`],
  ["a new funnel with a mistake", `/funnels?site=${COUNTED}&${DATES}`, async (page) => {
    await page.getByRole("button", { name: "Create a funnel" }).click();
    await page.getByRole("button", { name: "Save" }).click();
  }],
  ["the sites", "/sites?site=sample"],
  ["a new site", "/sites?site=sample", (page) => page.getByRole("button", { name: "Add a site" }).click()],
  ["no replay", "/replay"],
];

for (const [name, path, prepare] of STATES) {
  test(`axe finds nothing wrong with ${name}`, async ({ visitor, admin }) => {
    if (path.includes("heatmaps")) {
      const visited = await visitor.newPage();
      const sessionId = await recordedVisit(visited);
      await visited.getByRole("button", { name: "Show a tip" }).click();
      await leave(visited, sessionId, "Hide the tip");
    }
    const page = await admin.newPage();
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await expect(page.locator("main")).not.toContainText("Loading");
      await prepare?.(page);
      expect(await problemsOf(page), `${width} px wide`).toEqual([]);
      // Nothing makes the whole page scroll sideways.
      expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} px wide`).toBeLessThanOrEqual(width);
    }
  });
}

test("axe finds nothing wrong with a replay", async ({ visitor, admin }) => {
  const visited = await visitor.newPage();
  const sessionId = await recordedVisit(visited);
  await visited.getByText("Ferns like shade").click({ clickCount: 5, delay: 20 });
  await visited.getByRole("button", { name: "Show a tip" }).click();
  await leave(visited, sessionId, "Hide the tip");
  const page = await admin.newPage();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/replay?site=sample&session=${sessionId}`);
    await expect(page.getByRole("button", { name: /Rage click/ }).first()).toBeVisible();
    expect(await problemsOf(page), `${width} px wide`).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} px wide`).toBeLessThanOrEqual(width);
  }
});

/** Go to an element as someone without a mouse does, who also has to see where they are. */
async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 80; i++) {
    if (await target.evaluate((node) => node === document.activeElement)) {
      expect(await target.evaluate((node) => getComputedStyle(node).outlineStyle), "the focus can be seen").not.toBe("none");
      return;
    }
    // Only Chromium goes from the end of the page to its start: others go on to their own buttons.
    const isBefore = await target.evaluate((node) =>
      Boolean(document.activeElement!.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_PRECEDING));
    await page.keyboard.press(isBefore ? "Shift+Tab" : "Tab");
  }
  throw new Error(`The keyboard does not reach ${target}`);
}
const press = async (page: Page, target: Locator, key = "Enter") => {
  await tabTo(page, target);
  await page.keyboard.press(key);
};
const type = async (page: Page, target: Locator, text: string) => {
  await tabTo(page, target);
  await page.keyboard.type(text);
};
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: true });
const select = (page: Page, name: string) => page.getByRole("combobox", { name, exact: true });

test.describe("with the keyboard alone", () => {
  test("a visit is found, watched and deleted", async ({ visitor, admin }) => {
    const visited = await visitor.newPage();
    const sessionId = await recordedVisit(visited, "/?keyboard");
    await visited.getByRole("button", { name: "Show a tip" }).click();
    await leave(visited, sessionId, "Hide the tip");

    const page = await admin.newPage();
    await page.goto("/?site=sample");
    // From 30 days to 7. Typing "Last" would choose another one at each letter.
    await press(page, select(page, "Dates"), "ArrowUp");
    await expect(page).toHaveURL(/range=7d/);
    await press(page, page.getByRole("link", { name: "Recordings" }));
    await press(page, page.getByText("Filters", { exact: true }));
    await type(page, select(page, "Device"), "Desktop");
    await press(page, button(page, "Apply"));
    await expect(page).toHaveURL(/device=desktop/);
    // Other tests add visits to the same list, so this one is looked for by its address.
    await press(page, page.locator(`a[href*="${sessionId}"]`));

    await tabTo(page, page.getByRole("slider", { name: "Position" }));
    await page.keyboard.press("End");
    await expect(button(page, "Play again")).toBeVisible();
    await press(page, page.getByRole("button", { name: /^\d:\d\d Page/ }).first());
    // No longer at the end.
    await expect(button(page, "Play again")).toHaveCount(0);

    await page.reload();
    page.on("dialog", (dialog) => void dialog.accept());
    await expect(async () => {
      if (page.url().includes(sessionId)) await press(page, button(page, "Delete visit"));
      await expect(page).not.toHaveURL(new RegExp(sessionId), { timeout: 2000 });
    }).toPass();
  });

  test("a heatmap is chosen, and one of its elements", async ({ visitor, admin }) => {
    const visited = await visitor.newPage();
    const path = `/keyboard-${newId().slice(0, 8)}`;
    await visited.addInitScript((path) => { if (location.pathname === "/") history.replaceState(null, "", path); }, path);
    await recordedVisit(visited);
    await visited.getByRole("button", { name: "Show a tip" }).click();
    await leaveOnce(visited, () => expect(query("SELECT id FROM clicks WHERE path = ?", path)).toHaveLength(1));

    const page = await admin.newPage();
    await page.goto("/heatmaps?site=sample");
    await type(page, select(page, "Page"), path);
    await expect(page.getByText("1 page view, 1 click")).toBeVisible();
    await press(page, page.getByRole("button", { name: /#tip-button/ }));
    await expect(page.getByRole("button", { name: /#tip-button/ })).toHaveAttribute("aria-pressed", "true");
    await type(page, select(page, "View"), "Scroll");
    await expect(page.getByRole("table")).toBeVisible();
    // The recorded page itself scrolls with the arrow keys.
    const heatmap = page.getByRole("region", { name: "Heatmap" });
    await tabTo(page, heatmap);
    await page.keyboard.press("End");
    await expect.poll(() => heatmap.evaluate((node) => node.scrollHeight <= node.clientHeight || node.scrollTop > 0)).toBe(true);
  });

  test("a click event, a funnel and a site are added", async ({ admin }) => {
    const page = await admin.newPage();
    const suffix = newId().slice(0, 8);
    page.on("dialog", (dialog) => void dialog.accept());
    // A busy local database can refuse the first time.
    const save = (target: Locator, done: () => Promise<void>) => expect(async () => {
      if (await target.isVisible()) await press(page, target);
      await done();
    }).toPass();

    await page.goto("/events?site=other");
    await press(page, button(page, "Create a click event"));
    // The form is where the button was, and has the focus.
    await expect(page.getByRole("textbox", { name: "Name" })).toBeFocused();
    await page.keyboard.type(`Menu ${suffix}`);
    await type(page, page.getByLabel("CSS selector"), "#menu");
    await save(button(page, "Create"), () => expect(page.getByRole("cell", { name: `Menu ${suffix}`, exact: true })).toBeVisible({ timeout: 2000 }));
    await save(button(page, `Delete Menu ${suffix}`), () => expect(page.getByRole("cell", { name: `Menu ${suffix}`, exact: true })).toHaveCount(0, { timeout: 2000 }));

    await page.goto("/funnels?site=other");
    await press(page, button(page, "Create a funnel"));
    await page.keyboard.type(`Funnel ${suffix}`);
    for (const [step, path] of [[1, "/"], [2, "/pricing"]] as const) {
      await type(page, page.getByRole("group", { name: `Step ${step}` }).getByLabel("Path"), path);
    }
    await save(button(page, "Save"), () => expect(select(page, "Funnel").locator("option:checked")).toHaveText(`Funnel ${suffix}`, { timeout: 2000 }));

    await page.goto("/sites");
    await press(page, button(page, "Add a site"));
    await type(page, page.getByRole("textbox", { name: /^Name/ }), `Site ${suffix}`);
    await type(page, page.getByRole("textbox", { name: /key/i }), `site-${suffix}`);
    await type(page, page.getByRole("textbox", { name: /^(Origins|Addresses)/ }), "https://keyboard.example");
    await save(button(page, "Add site"), () => expect(page.getByRole("heading", { name: `Install on Site ${suffix}` })).toBeVisible({ timeout: 2000 }));
  });
});

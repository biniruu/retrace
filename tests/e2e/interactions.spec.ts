import type { Page } from "@playwright/test";
import { query } from "../harness.ts";
import { changePage, expect, sendNow, test, visit, withConfig } from "./visit.ts";

const clicksOf = (sessionId: string) => query("SELECT * FROM clicks WHERE session_id = ? ORDER BY ts, id", sessionId);
const eventsOf = (sessionId: string) =>
  query("SELECT name, source, props FROM events WHERE session_id = ? ORDER BY ts, id", sessionId);

/** Leave the page, so that it sends the rest, and wait until `check` holds. */
async function afterLeaving(page: Page, check: () => void) {
  await page.goto("about:blank");
  await expect(check).toPass();
}

test("a click is stored with its element and position, without any text", async ({ visitor }) => {
  const page = await visitor.newPage();
  await page.setViewportSize({ width: 1000, height: 400 });
  const sessionId = await visit(page);
  const button = page.getByRole("button", { name: "Send" });
  await button.scrollIntoViewIfNeeded();
  const scrolled = await page.evaluate(() => window.scrollY);
  expect(scrolled).toBeGreaterThan(0);
  const box = (await button.boundingBox())!;
  await button.click({ position: { x: box.width / 4, y: box.height / 2 } });
  await page.getByLabel("Name").fill("zebra");
  await page.getByLabel("Name").click();
  await page.locator("#tip-button").focus();
  await page.keyboard.press("Enter");

  await afterLeaving(page, () => expect(clicksOf(sessionId)).toHaveLength(3));
  const clicks = clicksOf(sessionId);
  const [send, field, key] = clicks;
  expect(send).toMatchObject({ selector: "body > main > form > button", path: "/", device: "tablet", is_rage: 0, is_dead: 0 });
  // The mouse stands on whole pixels, and one is up to 2% of this button.
  expect(Math.abs(Number(send.rel_x) - 25)).toBeLessThan(2);
  expect(Math.abs(Number(send.rel_y) - 50)).toBeLessThan(2);
  expect(Number(send.page_x_pct)).toBeCloseTo((box.x + box.width / 4) / 10, 0);
  expect(Math.abs(Number(send.page_y) - (box.y + box.height / 2 + scrolled))).toBeLessThan(1.5);
  expect(field.selector).toBe("body > main > form > label:nth-of-type(1) > input");
  expect(key).toMatchObject({ selector: "#tip-button", rel_x: 50, rel_y: 50 });
  expect(JSON.stringify(clicks)).not.toMatch(/Send|zebra|tip"?>|Show/);
});

test("each selector finds the one element it was made for", async ({ visitor }) => {
  const page = await visitor.newPage();
  await changePage(page, (html) => document.querySelector("main")!.insertAdjacentHTML("beforeend", html), `
    <section id="odd">
      <button id="user-1234567">a</button><button id="jane@example.test">b</button><button id="twice">c</button>
      <button id="twice">d</button><button id="with space">e</button>
      <form><input name="id" /><button type="button">f</button></form>
      <svg width="20" height="20"><rect width="20" height="20"></rect></svg>
      ${"<div>".repeat(300)}<button>g</button>${"</div>".repeat(300)}
    </section>`);
  const sessionId = await visit(page);
  // It would cover the lowest ones.
  await page.evaluate(() => document.querySelector("retrace-banner")?.remove());
  const targets = page.locator("#odd button, #odd rect");
  const count = await targets.count();
  for (let i = 0; i < count; i++) await targets.nth(i).click();
  // Look them up in a copy of the page, because leaving it is what sends them.
  const other = await visitor.newPage();
  await other.setContent(await page.content());
  await afterLeaving(page, () => expect(clicksOf(sessionId)).toHaveLength(count));
  const selectors = clicksOf(sessionId).map((row) => String(row.selector));
  const matches = await other.evaluate((all) => {
    const order = [...document.querySelectorAll("#odd button, #odd rect")];
    return all.map((selector) => [...document.querySelectorAll(selector)].map((element) => order.indexOf(element)));
  }, selectors);
  // The last one is too deep to name: it matches nothing, and its position is used.
  expect(matches).toEqual([...Array.from({ length: count - 1 }, (_, i) => [i]), []]);
  expect(selectors.join()).not.toMatch(/1234567|jane/);
});

test("movement is counted in a grid, and depth in percent", async ({ visitor }) => {
  const page = await visitor.newPage();
  await page.setViewportSize({ width: 1000, height: 600 });
  await changePage(page, () => { document.querySelector("main")!.style.height = "3000px"; }, null);
  const sessionId = await visit(page);
  const moveTo = async (x: number, y: number) => {
    await page.mouse.move(x, y);
    await page.waitForTimeout(120);
  };
  // Columns are 20 px wide here, so (105, 45) is column 5 of row 2.
  await moveTo(105, 45);
  await moveTo(110, 50);
  await moveTo(999, 0);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  await page.evaluate(() => scrollTo(0, 1000));
  await moveTo(105, 45);

  const grid = () => query("SELECT m.cells, m.samples, p.max_scroll_pct FROM move_grids m JOIN pageviews p ON p.id = m.pageview_id WHERE p.session_id = ?", sessionId)[0];
  await afterLeaving(page, () => expect(grid()?.samples).toBe(4));
  expect(grid()).toEqual({
    // Row 52 is 1,045 px down the page.
    cells: JSON.stringify({ [2 * 50 + 5]: 2, 49: 1, [52 * 50 + 5]: 1 }), samples: 4, max_scroll_pct: Math.round((1600 / height) * 100),
  });
});

test("a movement grid stops at 2,000 cells", async ({ visitor }) => {
  const page = await visitor.newPage();
  await page.setViewportSize({ width: 1000, height: 1000 });
  await changePage(page, () => { document.querySelector("main")!.style.height = "4000px"; }, null);
  const sessionId = await visit(page);
  await page.evaluate(() => {
    let time = performance.now();
    const move = (clientX: number, clientY: number) => {
      const event = new PointerEvent("pointermove", { clientX, clientY, pointerType: "mouse", bubbles: true });
      Object.defineProperty(event, "timeStamp", { value: (time += 200) });
      document.body.dispatchEvent(event);
    };
    // 50 columns in each of 45 rows is 2,250 cells.
    for (let row = 0; row < 45; row++) for (let column = 0; column < 50; column++) move(column * 20 + 5, row * 20 + 5);
    // One of the first cells can still grow.
    move(5, 5);
  });
  const cells = () => JSON.parse(String(query("SELECT cells FROM move_grids m JOIN pageviews p ON p.id = m.pageview_id WHERE p.session_id = ?", sessionId)[0]?.cells ?? "{}"));
  await afterLeaving(page, () => expect(Object.keys(cells())).toHaveLength(2000));
  expect([cells()[0], cells()[1]]).toEqual([2, 1]);
  expect(Object.keys(cells()).at(-1)).toBe("1999");
});

test("custom events and click events are stored, and those outside the limits are not", async ({ visitor }) => {
  const page = await visitor.newPage();
  const warnings: string[] = [];
  page.on("console", (message) => { if (message.type() === "warning") warnings.push(message.text()); });
  await withConfig(page, { clickEvents: [
    { name: "tip", selector: "main #tip-button" }, { name: "broken", selector: "p:nope" }, { name: "any button", selector: "button" },
  ] });
  const sessionId = await visit(page);
  await page.evaluate(() => {
    const { retrace } = window as unknown as { retrace: { track(name: unknown, props?: unknown): void } };
    const props = { plan: "free", seats: 2, trial: true };
    retrace.track("signup", props);
    // Too late to change what was tracked.
    props.plan = "changed";
    retrace.track("plain");
    for (const [name, value] of [
      ["", null], ["a".repeat(65), null], [5, null], ["props", { a: { b: 1 } }], ["props", { a: "x".repeat(1025) }],
      ["props", Object.fromEntries(Array.from({ length: 11 }, (_, i) => [i, i]))],
    ]) retrace.track(name, value);
  });
  await page.getByRole("button", { name: "Show a tip" }).click();
  await page.getByText("Ferns like shade").click();

  await afterLeaving(page, () => expect(eventsOf(sessionId)).toHaveLength(4));
  expect(eventsOf(sessionId)).toEqual(expect.arrayContaining([
    { name: "signup", source: "code", props: '{"plan":"free","seats":2,"trial":true}' },
    { name: "plain", source: "code", props: null },
    { name: "tip", source: "click", props: null },
    { name: "any button", source: "click", props: null },
  ]));
  expect(warnings.filter((text) => text.startsWith("retrace:"))).toHaveLength(6);
});

test("an event tracked before the config has arrived is kept", async ({ visitor }) => {
  const page = await visitor.newPage();
  await page.route("**/v1/config/**", async (route) => {
    await page.evaluate(() => (window as unknown as { retrace: { track(name: string): void } }).retrace.track("early"));
    await route.continue();
  });
  const sessionId = await visit(page);
  // Not by leaving: WebKit drops what is on its way from a page whose requests are being intercepted.
  await expect(async () => {
    await sendNow(page);
    expect(eventsOf(sessionId)).toEqual([{ name: "early", source: "code", props: null }]);
  }).toPass();
});

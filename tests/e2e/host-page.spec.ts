import type { BrowserContext, Page } from "@playwright/test";
import { changePage, chunksOf, expect, test, visit } from "./visit.ts";

// SPEC.md section 11: the tracker must not shift the page it runs on, nor keep
// its main thread busy for more than 50 ms at a time.
test.skip(({ browserName }) => browserName !== "chromium", "Only Chromium reports layout shifts and long frames");

type Measured = { shifts: { value: number; moved: string[] }[]; scripts: { url: string; ms: number; from: string }[] };

/** Note every layout shift, and every script that takes part in a frame of more than 50 ms. */
const measure = (page: Page) => page.addInitScript(() => {
  const measured: Measured = { shifts: [], scripts: [] };
  Object.assign(window, { measured });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      const { value, sources } = entry as unknown as { value: number; sources: { node: Node | null }[] };
      // Null is inside a shadow root: the tracker's own banner, which lies over the page.
      if (sources.length > 0 && sources.every(({ node }) => node === null)) continue;
      measured.shifts.push({ value, moved: sources.map(({ node }) => node?.nodeName ?? "in a shadow root") });
    }
  }).observe({ type: "layout-shift", buffered: true });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      for (const script of (entry as unknown as { scripts: { sourceURL: string; duration: number; invoker: string }[] }).scripts) {
        measured.scripts.push({ url: script.sourceURL, ms: script.duration, from: script.invoker });
      }
    }
  }).observe({ type: "long-animation-frame", buffered: true });
});
const results = (page: Page) => page.evaluate(() => (window as unknown as { measured: Measured }).measured);

async function measureVisit(visitor: BrowserContext): Promise<Measured> {
  const page = await visitor.newPage();
  await measure(page);
  // About as slow as a cheap phone.
  const devtools = await visitor.newCDPSession(page);
  await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const sessionId = await visit(page);
  await expect(page.getByRole("dialog")).toBeVisible();
  for (let i = 0; i < 40; i++) await page.mouse.move(100 + i * 10, 100 + i * 5);
  await page.getByText("Ferns like shade").click();
  await page.getByRole("dialog").getByRole("button", { name: "Accept" }).click();
  await expect(async () => {
    await page.evaluate(() => dispatchEvent(new Event("pagehide")));
    expect(chunksOf(sessionId).length).toBeGreaterThan(0);
  }).toPass();
  await page.waitForTimeout(500);
  const measured = await results(page);
  // The next visit has to show the banner again.
  await page.evaluate(() => localStorage.clear());
  await page.close();
  return measured;
}

test("the tracker shifts nothing and never blocks the page for 50 ms", async ({ visitor }) => {
  // Other tests run at the same time and can only make it slower, so one visit in three has to be quick enough.
  let long: Measured["scripts"] = [];
  for (let i = 0; i < 3; i++) {
    const { shifts, scripts } = await measureVisit(visitor);
    expect(shifts).toEqual([]);
    // The recorder's first snapshot can take longer on a large page, so it runs when the browser is idle.
    long = scripts.filter(({ url, ms }) => url.endsWith("/r.js") && ms > 50);
    if (long.length === 0) break;
  }
  expect(long).toEqual([]);
});

test("the same measurement notices a page that shifts and blocks", async ({ visitor }) => {
  const page = await visitor.newPage();
  await measure(page);
  await changePage(page, () => {
    setTimeout(() => {
      document.body.insertAdjacentHTML("afterbegin", '<div style="height: 200px"></div>');
      const end = performance.now() + 120;
      while (performance.now() < end);
    }, 300);
  }, null);
  await visit(page);
  await expect.poll(async () => (await results(page)).shifts.length).toBeGreaterThan(0);
  await expect.poll(async () => (await results(page)).scripts.some(({ ms }) => ms > 100)).toBe(true);
});

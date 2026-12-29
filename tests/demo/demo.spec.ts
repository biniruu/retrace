import { expect, type Page, test } from "@playwright/test";
import { DEMO_NOW } from "../../config/resources.ts";
import { DAY_MS } from "../../packages/shared/src/index.ts";
import { isChange, PAGES, ROUTES } from "../workers/routes.ts";

const SITE = "fern-and-field";

test("everyone can read, and every change is refused", async ({ request }) => {
  const sites = async () => (await request.get("/api/sites")).text();
  const before = await sites();
  expect(JSON.parse(before).sites.map(({ id }: { id: string }) => id)).toEqual([SITE]);
  const changes = ROUTES.filter(({ method }) => isChange(method));
  expect(changes.length).toBeGreaterThan(5);
  for (const { method, path } of changes) {
    // The demo's own site too, which these would really change.
    for (const target of new Set([path, path.replace("/sites/none", `/sites/${SITE}`).replace("site=sample", `site=${SITE}`)])) {
      const answer = await request.fetch(target, {
        method, headers: { "sec-fetch-site": "same-origin", "cf-access-jwt-assertion": "anything" }, data: { name: "Changed", selector: "a" },
      });
      expect(answer.status(), `${method} ${target}`).toBe(403);
      expect((await answer.json()).error).toMatch(/demo/);
    }
  }
  expect(await sites()).toBe(before);
});

/** Open a page and wait until everything on it has loaded. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator("main")).not.toContainText("Loading");
  await page.waitForLoadState("networkidle");
}

test("every page says that this is a demo, and follows its own policy", async ({ page }) => {
  const problems: string[] = [];
  page.on("console", (message) => {
    // Full browsers ask for a tab icon, which there is not. Playwright's own Chromium does not ask.
    if (message.type() === "error" && !message.location().url.endsWith("/favicon.ico")) problems.push(message.text());
  });
  page.on("pageerror", (error) => problems.push(String(error)));
  for (const path of PAGES) {
    await page.goto(path);
    await expect(page.getByText("Demo: all data here is generated, and nothing can be changed.")).toBeVisible();
  }
  expect(problems).toEqual([]);
});

test("the demo looks the same a year later", async ({ browser }) => {
  const seen: Record<string, string>[] = [];
  for (const time of [DEMO_NOW, DEMO_NOW + 365 * DAY_MS]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.clock.setFixedTime(time);
    const texts: Record<string, string> = {};
    for (const path of PAGES.filter((path) => path !== "/replay")) {
      await open(page, path);
      texts[path] = await page.locator("body").innerText();
    }
    seen.push(texts);
    await context.close();
  }
  expect(seen[1]).toEqual(seen[0]);
  // It is not the same because it is empty.
  for (const [path, text] of Object.entries(seen[0])) expect(text.length, path).toBeGreaterThan(300);
});

test("a refused change is explained on the page", async ({ page }) => {
  await open(page, "/funnels");
  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: /^Delete/ }).first().click();
  await expect(page.getByText("This is a demo, so nothing can be changed")).toBeVisible();
});

test("there is something to see on each page", async ({ page }) => {
  await open(page, "/recordings");
  await expect(page.getByRole("row")).toHaveCount(51);
  await page.getByRole("row").nth(1).getByRole("link").first().click();
  await expect(page.getByRole("slider", { name: "Position" })).toBeVisible();
  await expect(page.frameLocator("iframe[title='Recorded page']").getByText("Fern & Field").first()).toBeVisible();

  for (const view of ["clicks", "moves", "scroll"]) {
    await open(page, `/heatmaps?path=/kits/starter&device=desktop&view=${view}`);
    await expect(page.frameLocator("iframe[title='Recorded page']").getByRole("heading", { name: "Starter kit" })).toBeVisible();
    await expect(page.getByText("Fewer than 30 page views")).toHaveCount(0);
  }
  await open(page, "/funnels");
  await expect(page.getByText("of the visits that took the first step also took the last one")).toBeVisible();
});

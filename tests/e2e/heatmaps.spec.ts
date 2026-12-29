import type { BrowserContext, Locator, Page } from "@playwright/test";
import { newId, query } from "../harness.ts";
import { changePage, chunksOf, expect, recordedVisit, sendNow, test } from "./visit.ts";

const frameOf = (page: Page) => page.frameLocator("iframe[title='Recorded page']");
/** An address that no other test uses, nor this one in another browser. */
const newPath = (name: string) => `/${name}-${newId().slice(0, 8)}`;
const WIDTHS = { mobile: 390, tablet: 800, desktop: 1280 };

/** Visit the sample page under an address of its own, so that other tests add nothing to it. */
async function visitAs(visitor: BrowserContext, path: string, width: number, change?: () => void) {
  const page = await visitor.newPage();
  await page.setViewportSize({ width, height: 700 });
  await page.addInitScript((path) => { if (location.pathname === "/") history.replaceState(null, "", path); }, path);
  if (change) await changePage(page, change, null);
  const sessionId = await recordedVisit(page);
  return { page, sessionId };
}

/** Wait until the visit has stored so many clicks, then leave. */
async function finish(page: Page, sessionId: string, clicks: number) {
  await expect(async () => {
    await sendNow(page);
    expect(query("SELECT id FROM clicks WHERE session_id = ?", sessionId)).toHaveLength(clicks);
  }).toPass();
  await page.close();
}

async function openHeatmap(admin: BrowserContext, query: string) {
  const page = await admin.newPage();
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.goto(`/heatmaps?site=sample&${query}`);
  return page;
}

/** How strong the map is over the middle of an element of the recorded page, from 0 to 255. */
async function heatOn(page: Page, element: Locator): Promise<number> {
  const target = (await element.boundingBox())!;
  const canvas = page.locator(".heat-window canvas");
  const box = (await canvas.boundingBox())!;
  return canvas.evaluate((node: HTMLCanvasElement, [x, y]) => node.getContext("2d")!.getImageData(Math.round(x), Math.round(y), 1, 1).data[3],
    [target.x + target.width / 2 - box.x, target.y + target.height / 2 - box.y]);
}

test("clicks appear on the elements that were clicked, each on its own device only", async ({ visitor, admin }) => {
  const path = newPath("heat-devices");
  const clicked = { mobile: "Send", tablet: "Ask us a question", desktop: "Show a tip" };
  for (const [device, width] of Object.entries(WIDTHS) as [keyof typeof WIDTHS, number][]) {
    const { page, sessionId } = await visitAs(visitor, path, width);
    if (await page.getByRole("dialog").isVisible()) await page.getByRole("button", { name: "Accept" }).click();
    await page.getByText(clicked[device], { exact: true }).click();
    await finish(page, sessionId, 1);
  }
  const page = await openHeatmap(admin, `path=${path}&device=mobile`);
  for (const device of Object.keys(WIDTHS) as (keyof typeof WIDTHS)[]) {
    await page.getByRole("combobox", { name: "Device" }).selectOption(device);
    await expect(page.getByText("1 page view, 1 click")).toBeVisible();
    await expect(page.locator("iframe[title='Recorded page']")).toHaveAttribute("width", String(WIDTHS[device]));
    for (const [other, text] of Object.entries(clicked)) {
      const element = frameOf(page).getByText(text, { exact: true });
      // The map scrolls the page behind it.
      await page.getByRole("region", { name: "Heatmap" }).evaluate((node, last) => { node.scrollTop = last ? node.scrollHeight : 0; }, text === "Send");
      const heat = () => heatOn(page, element);
      if (other === device) await expect.poll(heat, `${text} on ${device}`).toBeGreaterThan(100);
      else expect(await heat(), `${text} on ${device}`).toBe(0);
    }
  }
});

test("a click whose element is gone is placed by its position, and counted", async ({ visitor, admin }) => {
  const path = newPath("heat-gone");
  // The extra button is in this visit's page, and not in the next one's, which is the newer snapshot.
  const first = await visitAs(visitor, path, 1280, () =>
    document.querySelector("h1")!.insertAdjacentHTML("beforebegin", '<button id="gone" style="position: absolute; left: 40px; top: 300px">Gone</button>'));
  await first.page.locator("#gone").click();
  await first.page.getByRole("button", { name: "Show a tip" }).click({ clickCount: 5, delay: 30 });
  await finish(first.page, first.sessionId, 6);
  const second = await visitAs(visitor, path, 1280);
  await finish(second.page, second.sessionId, 0);

  const page = await openHeatmap(admin, `path=${path}`);
  await expect(page.getByText("2 page views, 6 clicks")).toBeVisible();
  await expect(frameOf(page).getByRole("button", { name: "Show a tip" })).toBeVisible();
  await expect(frameOf(page).getByText("Gone")).toHaveCount(0);
  await expect(page.getByText("1 of these are placed by their position on the page")).toBeVisible();
  // Where the button was: its middle, in pixels of the recorded page.
  const heat = () => page.locator(".heat-window canvas").evaluate((node: HTMLCanvasElement) => {
    const scale = node.width / 1280;
    return node.getContext("2d")!.getImageData(Math.round(70 * scale), Math.round(320 * scale), 1, 1).data[3];
  });
  await expect.poll(heat).toBeGreaterThan(50);

  // Details of one element, chosen on the map and in the list.
  const tip = (await frameOf(page).getByRole("button", { name: "Show a tip" }).boundingBox())!;
  await page.mouse.click(tip.x + 5, tip.y + 5);
  await expect(page.getByRole("status")).toContainText("5 clicks, 83%");
  await expect(page.getByRole("status")).toContainText("#tip-button");
  await page.getByRole("button", { name: /#gone$/ }).press("Enter");
  await expect(page.getByRole("status")).toContainText("1 click, 17%");
  // Rage clicks alone: the burst is one.
  await page.getByLabel("Show").selectOption("rage");
  await expect(page.getByText("2 page views, 1 rage click")).toBeVisible();
  await expect(page.getByRole("button", { name: /#gone$/ })).toHaveCount(0);
  await page.getByLabel("Show").selectOption("dead");
  await expect(page.getByText("None on these dates.")).toBeVisible();
});

test("the page behind the map runs no scripts, and its absence is explained", async ({ visitor, admin }) => {
  const path = newPath("heat-script");
  const { page: visited, sessionId } = await visitAs(visitor, path, 1280, () => {
    const script = document.createElement("script");
    script.textContent = "document.title = 'It ran'; (top ?? window).scriptRan = true;";
    document.body.append(script);
    document.body.insertAdjacentHTML("beforeend", '<img src="data:," onerror="top.scriptRan = true" />');
  });
  await finish(visited, sessionId, 0);
  expect(chunksOf(sessionId)[0].text).toContain("onerror");
  const page = await openHeatmap(admin, `path=${path}`);
  await expect(frameOf(page).getByRole("heading", { name: "Growing ferns indoors" })).toBeVisible();
  await expect(page.locator("iframe[title='Recorded page']")).toHaveAttribute("sandbox", "allow-same-origin");
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => "scriptRan" in window)).toBe(false);

  await page.goto(`/heatmaps?site=sample&path=${path}&device=tablet`);
  await expect(page.getByText("There is no snapshot of this page on this device")).toBeVisible();
  await expect(page.locator("iframe[title='Recorded page']")).toHaveCount(0);
});

test("movement and scrolling are drawn, and a small sample is pointed out below 30 page views", async ({ visitor, admin }) => {
  const path = newPath("heat-moves");
  const { page: visited, sessionId } = await visitAs(visitor, path, 1280, () => { document.body.style.height = "2800px"; });
  await visited.mouse.move(100, 100);
  await visited.waitForTimeout(150);
  await visited.mouse.move(600, 150);
  await visited.waitForTimeout(150);
  await visited.mouse.move(605, 155);
  // The local database can be busy for a moment, so leave only once the movement is stored.
  await expect(async () => {
    await sendNow(visited);
    expect(query("SELECT m.samples FROM move_grids m JOIN pageviews p ON p.id = m.pageview_id WHERE p.session_id = ?", sessionId)).toEqual([{ samples: 3 }]);
  }).toPass();
  await visited.close();

  const page = await openHeatmap(admin, `path=${path}&view=moves`);
  await expect(page.getByText("1 page view, 1 with mouse movement")).toBeVisible();
  const heading = frameOf(page).getByRole("heading", { name: "Growing ferns indoors" });
  await expect(heading).toBeVisible();
  const at = (x: number, y: number) => page.locator(".heat-window canvas").evaluate((node: HTMLCanvasElement, [x, y]) => {
    const scale = node.width / 1280;
    return node.getContext("2d")!.getImageData(Math.round(x * scale), Math.round(y * scale), 1, 1).data[3];
  }, [x, y]);
  await expect.poll(() => at(605, 155)).toBeGreaterThan(200);
  expect(await at(100, 100)).toBeGreaterThan(60);
  expect(await at(900, 400)).toBe(0);

  await page.getByRole("combobox", { name: "View" }).selectOption("scroll");
  const row = (depth: string) => page.getByRole("row", { name: new RegExp(`^${depth}% `) });
  await expect(row("20")).toContainText("100%");
  await expect(row("50")).toContainText("0%");
  // Dark where everyone got to, and light where nobody did.
  const red = () => page.locator(".heat-window canvas").evaluate((node: HTMLCanvasElement) => {
    const context = node.getContext("2d")!;
    return [10, node.height - 10].map((y) => context.getImageData(5, y, 1, 1).data[0]);
  });
  const [seen, unseen] = await red();
  expect(seen).toBeGreaterThan(110);
  expect(seen).toBeLessThan(135);
  expect(unseen).toBe(seen);
  await page.getByRole("region", { name: "Heatmap" }).evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect.poll(async () => (await red())[1]).toBeGreaterThan(240);
  await expect(page.getByText(/On average, 2[45]% of the page is seen without scrolling/)).toBeVisible();
  await expect(page.getByText("Fewer than 30 page views")).toBeVisible();

  // The notice goes by the number in the answer.
  for (const [views, isSmall] of [[29, true], [30, false]] as const) {
    await page.route("**/api/heatmap?**", async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...(await response.json()), views } });
    });
    await page.reload();
    await expect(page.getByText(`${views} page views`, { exact: true })).toBeVisible();
    await expect(page.getByText("Fewer than 30 page views")).toHaveCount(isSmall ? 1 : 0);
  }
});

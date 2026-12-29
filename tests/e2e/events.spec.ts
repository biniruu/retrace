import { COUNTED, day, EXPECTED } from "../fixtures/counted.ts";
import { newId, query } from "../harness.ts";
import { expect, recordedVisit, sendNow, test } from "./visit.ts";

test("the list of events has the counts made by hand", async ({ admin }) => {
  const page = await admin.newPage();
  await page.goto(`/events?site=${COUNTED}&range=custom&from=${day(6)}&to=${day(0)}`);
  const rows = page.getByRole("table", { name: "Events", exact: true }).getByRole("row");
  await expect(rows).toHaveCount(EXPECTED.events.length + 1);
  expect((await rows.allInnerTexts()).slice(1).map((row) => row.split("\t"))).toEqual(
    EXPECTED.events.map(({ name, source, events, sessions }) => [name, source === "code" ? "The site's code" : "A click event", String(events), String(sessions)]));
});

test("a click event is previewed, created and recorded by the next visit", async ({ visitor, admin }) => {
  const visited = await visitor.newPage();
  // An address of its own, so that no other test adds a newer snapshot.
  const path = `/event-preview-${newId().slice(0, 8)}`;
  await visited.addInitScript((path) => { if (location.pathname === "/") history.replaceState(null, "", path); }, path);
  await recordedVisit(visited);
  const page = await admin.newPage();
  await page.goto("/events?site=sample");
  await page.getByRole("button", { name: "Create a click event" }).click();
  await page.getByLabel("Preview on").selectOption(`desktop ${path}`);
  const selector = page.getByLabel("CSS selector");
  const create = page.getByRole("button", { name: "Create", exact: true });

  await selector.fill("main > > p[");
  await expect(page.getByText("This is not a valid CSS selector.")).toBeVisible();
  await expect(create).toBeDisabled();
  await selector.fill("#nothing-like-this");
  await expect(page.getByText("Nothing on this page matches.")).toBeVisible();

  await selector.fill("main > p:first-of-type");
  await expect(page.getByText("Matches 1 element on this page.")).toBeVisible();
  const colorOver = async (text: string) => {
    const box = (await page.frameLocator("iframe[title='Recorded page']").getByText(text).first().boundingBox())!;
    const canvas = page.locator(".heat-window canvas");
    const own = (await canvas.boundingBox())!;
    return canvas.evaluate((node: HTMLCanvasElement, [x, y]) => node.getContext("2d")!.getImageData(Math.round(x), Math.round(y), 1, 1).data[3],
      [box.x + box.width / 2 - own.x, box.y + box.height / 2 - own.y]);
  };
  await expect.poll(() => colorOver("Ferns like shade")).toBeGreaterThan(50);
  expect(await colorOver("Growing ferns indoors")).toBe(0);

  const name = `First paragraph ${newId().slice(0, 8)}`;
  await page.getByRole("textbox", { name: "Name" }).fill(name);
  await create.click();
  const rules = page.getByRole("table", { name: "Click events" });
  await expect(rules.getByRole("cell", { name, exact: true })).toBeVisible();

  // A new browser, because the settings of a site are kept for five minutes.
  const context = await visitor.browser()!.newContext();
  await context.addInitScript(() => Object.defineProperty(navigator, "webdriver", { value: false }));
  const next = await context.newPage();
  const sessionId = await recordedVisit(next);
  await next.getByText("Ferns like shade").click();
  await expect(async () => {
    await sendNow(next);
    // The same test in another browser may have a click event of its own just now.
    expect(query("SELECT name, source FROM events WHERE session_id = ?", sessionId)).toContainEqual({ name, source: "click" });
  }).toPass();
  await context.close();
  await page.reload();
  await expect(page.getByRole("table", { name: "Events", exact: true }).getByRole("row", { name: new RegExp(name) })).toContainText("A click event");

  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: `Delete ${name}` }).click();
  await expect(page.getByRole("button", { name: `Delete ${name}` })).toHaveCount(0);
});

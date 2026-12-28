import { COUNTED, day, EXPECTED } from "../fixtures/counted.ts";
import { expect, test } from "./visit.ts";

const period = `site=${COUNTED}&range=custom&from=${day(6)}&to=${day(0)}`;

test("the overview shows the figures counted by hand", async ({ admin }) => {
  const page = await admin.newPage();
  await page.goto(`/?${period}`);
  // Worked out by hand from the counts in the fixture.
  const tiles = {
    "Visits": ["8", "+167% from 3"],
    "Page views": ["15", "+275% from 4"],
    "Known visitors": ["3", "+200% from 1", "Consented visitors only"],
    "Returning visits": ["60%", "Was 0%", "Consented visitors only"],
    "Pages per visit": ["1.9", "+41% from 1.3"],
    "Active time": ["0:11", "-49% from 0:22"],
    "Bounce rate": ["33%", "-33% from 50%"],
  };
  for (const [name, texts] of Object.entries(tiles)) {
    const tile = page.locator(".tiles > div").filter({ has: page.getByText(name, { exact: true }) });
    for (const text of texts) await expect(tile, name).toContainText(text);
  }
  await expect(page.getByText("25% of visits are anonymous")).toBeVisible();

  const shown: Record<string, string> = {
    pages: "Top pages", entries: "Entry pages", referrers: "Referrers", campaigns: "Campaigns", countries: "Countries", devices: "Devices", browsers: "Browsers",
  };
  const names: Record<string, string> = { NL: "Netherlands", DE: "Germany", US: "United States", mobile: "Mobile", desktop: "Desktop", tablet: "Tablet" };
  for (const [name, rows] of Object.entries(EXPECTED.tables)) {
    const cells = await page.getByRole("table", { name: shown[name] }).getByRole("cell").allInnerTexts();
    expect(cells.map((text) => text.trim()), name).toEqual(rows.flatMap(([label, count]) =>
      [label === null ? (name === "referrers" ? "No referrer" : "Unknown") : (names[label] ?? label), String(count)]));
  }

  await page.getByText("Show as a table").click();
  const days = await page.getByRole("table", { name: "Visits by day" }).getByRole("row").allInnerTexts();
  expect(days.slice(1).map((row) => row.split("\t").slice(1).map(Number))).toEqual(EXPECTED.days.toReversed().map(({ views, visits }) => [views, visits]));
});

test("the chart tells the figures of a day, by mouse and by keyboard", async ({ admin }) => {
  const page = await admin.newPage();
  await page.goto(`/?${period}`);
  const chart = page.getByRole("img", { name: "Visits by day" });
  const tip = page.locator(".chart .tip");
  await chart.scrollIntoViewIfNeeded();
  const box = (await chart.boundingBox())!;
  await page.mouse.move(box.x + box.width - 15, box.y + 60);
  await expect(tip).toContainText("6 Page views");
  await expect(tip).toContainText("3 Visits");
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();
  await chart.focus();
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await expect(tip).toContainText("3 Page views");
  await expect(tip).toContainText("2 Visits");
});

import { query } from "../harness.ts";
import { expect, leave, recordedVisit, test } from "./visit.ts";

test("the list shows a visit, and filters it in or out", async ({ visitor, admin }) => {
  const page = await visitor.newPage();
  await page.setViewportSize({ width: 800, height: 700 });
  const sessionId = await recordedVisit(page);
  await page.getByRole("button", { name: "Show a tip" }).click();
  await leave(page, sessionId, "Hide the tip");

  const list = await admin.newPage();
  await list.goto("/recordings?site=sample");
  const row = list.locator("tr", { has: list.locator(`a[href*="session=${sessionId}"]`) });
  await expect(row).toContainText("tablet");
  await expect(row.locator("td").nth(3)).toHaveText("/");

  await list.getByText("Filters").click();
  await list.getByLabel("Device").selectOption("tablet");
  await list.getByLabel("Page visited").fill("/*");
  await list.getByRole("button", { name: "Apply" }).click();
  await expect(list.getByText("Filters (2)")).toBeVisible();
  await expect(row).toBeVisible();
  await list.reload();
  await expect(list.getByLabel("Device")).toHaveValue("tablet");
  await expect(row).toBeVisible();

  await list.getByLabel("Page visited").fill("/nowhere");
  await list.getByRole("button", { name: "Apply" }).click();
  await expect(list.getByText("No visits match these filters and dates")).toBeVisible();
  await list.getByRole("button", { name: "Clear all" }).click();
  await expect(row).toBeVisible();
  expect(new URL(list.url()).search).toBe("?site=sample");
  expect(query("SELECT pageview_count FROM sessions WHERE id = ?", sessionId)).toEqual([{ pageview_count: 1 }]);
});

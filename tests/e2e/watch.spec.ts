import { DASHBOARD } from "../harness.ts";
import { expect, leave, recordedVisit, test } from "./visit.ts";

test("choosing a session in the list plays it, without running its scripts", async ({ visitor, admin }) => {
  const page = await visitor.newPage();
  const sessionId = await recordedVisit(page);
  // The page's own script shows the tip, so the replay can only show it if that was recorded.
  await page.getByRole("button", { name: "Show a tip" }).click();
  await leave(page, sessionId, "Hide the tip");

  const dashboard = await admin.newPage();
  const errors: string[] = [];
  dashboard.on("pageerror", (error) => errors.push(error.message));
  await dashboard.goto("/recordings?site=sample");
  await dashboard.locator(`a[href*="session=${sessionId}"]`).click();

  const replay = dashboard.frameLocator("iframe[title='Recorded page']");
  await expect(replay.getByRole("heading", { name: "Growing ferns indoors" })).toBeVisible();
  await expect(dashboard.getByRole("button", { name: "Play again" })).toBeVisible();
  await expect(replay.getByText("Stand the pot on a tray")).toBeVisible();
  await expect(dashboard.locator("iframe[title='Recorded page']")).toHaveAttribute("sandbox", "allow-same-origin");
  expect(errors).toEqual([]);
});

test("the player says so when there is nothing to play", async ({ admin }) => {
  const page = await admin.newPage();
  await page.goto(`/replay?session=${"0".repeat(32)}`);
  await expect(page.getByText("Error 404").first()).toBeVisible();
});

test("without signing in, the list shows no visits", async ({ visitor }) => {
  const page = await visitor.newPage();
  await page.goto(DASHBOARD);
  await expect(page.getByText("Not signed in")).toBeVisible();
});

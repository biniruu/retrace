import { query } from "../harness.ts";
import { chunksOf, expect, leave, recordedVisit, test } from "./visit.ts";

/** Every row of every table, as text. */
const wholeDatabase = () =>
  query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
    .map(({ name }) => `${name}: ${JSON.stringify(query(`SELECT * FROM "${name}"`))}`)
    .join("\n");

test("a visit is recorded, stored without what was typed, and played back", async ({ visitor, admin }) => {
  const typed = "Marigold-4817";
  const email = "marigold@typed.test";
  const inAddress = "marigold@address.test";

  const page = await visitor.newPage();
  const sessionId = await recordedVisit(page, `/?email=${inAddress}#question`);
  await page.getByRole("button", { name: "Show a tip" }).click();
  await page.getByLabel("Name").pressSequentially(typed);
  await page.getByLabel("Email").pressSequentially(email);
  await page.getByRole("textbox", { name: "Question" }).fill(typed);
  // Moving on is what makes the browser report the last field's value.
  await page.getByLabel("Name").focus();
  await leave(page, sessionId, "Hide the tip");

  // Both places hold the visit, so an empty search result means something.
  const database = wholeDatabase();
  const chunks = chunksOf(sessionId).map((chunk) => chunk.text).join("\n");
  expect(database).toContain(sessionId);
  expect(chunks).toContain("Growing ferns indoors");
  for (const secret of [typed, email, inAddress, encodeURIComponent(inAddress)]) {
    expect(database.toLowerCase()).not.toContain(secret.toLowerCase());
    expect(chunks.toLowerCase()).not.toContain(secret.toLowerCase());
  }

  const dashboard = await admin.newPage();
  await dashboard.goto("/recordings?site=sample");
  await dashboard.locator(`a[href*="session=${sessionId}"]`).click();
  const replay = dashboard.frameLocator("iframe[title='Recorded page']");
  await expect(replay.getByRole("heading", { name: "Growing ferns indoors" })).toBeVisible();
  await expect(replay.getByLabel("Name")).toHaveValue("*".repeat(typed.length));
  await expect(replay.getByLabel("Email")).toHaveValue("*".repeat(email.length));
  await expect(replay.getByRole("textbox", { name: "Question" })).toHaveValue("*".repeat(typed.length));
});

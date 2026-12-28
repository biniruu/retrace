import { COUNTED, day, FUNNELS } from "../fixtures/counted.ts";
import { newId } from "../harness.ts";
import { expect, test } from "./visit.ts";

test("a funnel is created, shows the counts made by hand, and leads to its drop-offs", async ({ admin }) => {
  const [{ all, stopped }] = FUNNELS;
  const page = await admin.newPage();
  await page.goto(`/funnels?site=${COUNTED}&range=custom&from=${day(6)}&to=${day(0)}`);
  await page.getByRole("button", { name: "Create a funnel" }).click();
  const name = `Sign-up ${newId().slice(0, 8)}`;
  await page.getByRole("textbox", { name: "Name" }).fill(name);
  const step = (number: number) => page.getByRole("group", { name: `Step ${number}` });
  // In the wrong order at first, to use the buttons.
  await step(1).getByLabel("Path").fill("pricing");
  await step(2).getByLabel("Path").fill("/");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Step 1 needs a path")).toBeVisible();
  await step(1).getByLabel("Path").fill("/pricing");
  await page.getByRole("button", { name: "Move step 1 down" }).click();
  await expect(step(1).getByLabel("Path")).toHaveValue("/");
  await page.getByRole("button", { name: "Add a step" }).click();
  await step(3).getByLabel("Kind").selectOption("event");
  await step(3).getByRole("combobox", { name: "Event", exact: true }).selectOption("signup");
  // A busy local database can refuse the first time.
  await expect(async () => {
    const save = page.getByRole("button", { name: "Save" });
    if (await save.isVisible()) await save.click();
    await expect(page.getByRole("combobox", { name: "Funnel", exact: true }).locator("option:checked")).toHaveText(name, { timeout: 2000 });
  }).toPass();

  const items = page.locator(".funnel li");
  for (const [i, [sessions]] of all.entries()) await expect(items.nth(i)).toContainText(`${sessions} visit`);
  await expect(page.getByText("33% of the visits that took the first step")).toBeVisible();
  await expect(items.nth(0)).toContainText("1 stopped here (33%)");
  await expect(items.nth(1)).toContainText("67% of the first step, typically 0:08 after the step before");
  await expect(items.nth(1)).toContainText("1 stopped here (50%)");
  await expect(items.nth(2)).toContainText("typically 1:00");
  await expect(page.getByText("is a click event")).toHaveCount(0);
  await expect(page.getByRole("row", { name: "Mobile" }).getByRole("cell")).toHaveText(["2", "1 (50%, 0:05)", "0 (0%)"]);
  await page.getByLabel("Compare by").selectOption("referrer");
  await expect(page.getByRole("row", { name: "search.example" }).getByRole("cell")).toHaveText(["1", "1 (100%, 0:10)", "1 (100%, 1:00)"]);

  await items.nth(0).getByRole("link", { name: "Watch drop-offs" }).click();
  await expect(page.getByRole("heading", { name: "Recordings" })).toBeVisible();
  await expect(page.getByLabel("Stopped after step 1")).toBeChecked();
  // The heading, and one visit.
  await expect(page.getByRole("row")).toHaveCount(1 + stopped[0].length);
  await expect(page.getByRole("row").nth(1)).toContainText("Germany");
  await page.getByLabel("Stopped after step 1").uncheck();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByRole("row")).toHaveCount(1 + 6);

  // Changed to a click event, it says since when there is data.
  await page.goBack();
  await page.goBack();
  await page.getByRole("button", { name: "Edit" }).click();
  await step(2).getByLabel("Kind").selectOption("event");
  await step(2).getByRole("combobox", { name: "Event", exact: true }).selectOption("menu (click event)");
  await page.getByRole("button", { name: "Remove step 3" }).click();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("“menu” is a click event. It has no data from before it was created")).toBeVisible();
  await expect(items).toHaveCount(2);

  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("combobox", { name: "Funnel", exact: true }).locator("option", { hasText: name })).toHaveCount(0);
});

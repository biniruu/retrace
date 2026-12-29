import { randomBytes } from "node:crypto";
import type { Page } from "@playwright/test";
import { query } from "../harness.ts";
import { serve } from "./serve.ts";
import { expect, recordedVisit, test } from "./visit.ts";

/** What the browser refused because of the page's Content Security Policy, from now on. */
async function watchPolicy(page: Page) {
  const refused: string[] = [];
  await page.exposeFunction("reportRefused", (text: string) => refused.push(text));
  await page.addInitScript(() => document.addEventListener("securitypolicyviolation", (event) =>
    (window as unknown as { reportRefused(text: string): void }).reportRefused(`${event.effectiveDirective} ${event.blockedURI} ${event.sample}`)));
  return refused;
}

test("the site and dates are kept in the address", async ({ admin }) => {
  const page = await admin.newPage();
  await page.goto("/recordings");
  const site = page.getByRole("combobox", { name: "Site", exact: true });
  const dates = page.getByLabel("Dates");
  await expect(dates).toHaveValue("30d");
  await site.selectOption({ label: "Other" });
  await dates.selectOption("7d");

  const expectState = async (range: string) => {
    await expect(site.locator("option:checked")).toHaveText("Other");
    await expect(dates).toHaveValue(range);
  };
  await expectState("7d");
  await page.reload();
  await expectState("7d");

  await dates.selectOption("custom");
  await page.getByLabel("From").fill("2026-01-10");
  await page.getByLabel("To", { exact: true }).fill("2026-02-10");
  await page.reload();
  await expectState("custom");
  await expect(page.getByLabel("From")).toHaveValue("2026-01-10");
  await expect(page.getByLabel("To", { exact: true })).toHaveValue("2026-02-10");

  // Links to other pages take them along, and the back button undoes a choice.
  await page.getByRole("link", { name: "Recordings" }).click();
  await expectState("custom");
  await dates.selectOption("today");
  await expect(page.getByLabel("From")).toHaveCount(0);
  await page.goBack();
  await expectState("custom");
});

test("the dashboard works under its Content Security Policy", async ({ visitor, admin }) => {
  const sessionId = await recordedVisit(await visitor.newPage());
  for (const path of ["/", "/recordings", "/sites", `/replay?session=${sessionId}`]) {
    const page = await admin.newPage();
    const refused = await watchPolicy(page);
    await page.goto(path);
    await expect(page.getByRole("combobox", { name: "Site", exact: true })).toBeVisible();
    if (path.startsWith("/replay")) {
      await expect(page.frameLocator("iframe[title='Recorded page']").getByRole("heading", { name: "Growing ferns indoors" })).toBeVisible();
    }
    expect(refused).toEqual([]);
    // It does refuse a script that something managed to add.
    await page.evaluate(() => {
      const script = document.createElement("script");
      script.textContent = "window.wasAdded = true";
      document.body.append(script);
    });
    await expect.poll(() => refused.length).toBe(1);
    expect(await page.evaluate(() => "wasAdded" in window)).toBe(false);
    await page.close();
  }
});

test("a site added in the browser accepts a visit that uses its snippet", async ({ visitor, admin, browserName }) => {
  const key = `added-${randomBytes(4).toString("hex")}`;
  const pages: Record<string, string> = {};
  const site = await serve(pages);
  try {
    if (browserName === "chromium") await admin.grantPermissions(["clipboard-read", "clipboard-write"]);
    const page = await admin.newPage();
    await page.goto("/sites");
    await page.getByRole("button", { name: "Add a site" }).click();
    await page.getByLabel("Name", { exact: true }).fill("Added here");
    await page.getByLabel("Key").fill(key);
    await page.getByLabel("Addresses").fill(site.origin);
    await page.getByLabel("Time zone").fill("Europe/Lisbon");
    // The warning is beside the mode, and stands out for the one that needs it.
    const warning = page.getByText("Recording by default generally conflicts with EU and UK rules");
    await expect(warning).toBeVisible();
    await page.getByLabel("Consent mode").selectOption("record");
    await expect(warning).toHaveClass("warning");
    await page.getByLabel("Text to mask").fill("p[");
    await page.getByRole("button", { name: "Add site" }).click();
    await expect(page.getByText("Not a valid CSS selector: p[")).toBeVisible();
    await page.getByLabel("Text to mask").fill(".name");
    // The local database can be busy for a moment, and then it takes another press.
    await expect(async () => {
      const add = page.getByRole("button", { name: "Add site" });
      if (await add.isVisible()) await add.click();
      await expect(page.getByRole("heading", { name: "Install on Added here" })).toBeVisible({ timeout: 2000 });
    }).toPass();
    const row = page.getByRole("row", { name: key });
    await expect(row).toContainText("Nothing yet");
    let snippet = await page.locator("#snippet").textContent();
    await page.getByRole("button", { name: "Copy" }).click();
    if (browserName === "chromium") {
      await expect(page.getByText("Copied")).toBeVisible();
      snippet = await page.evaluate(() => navigator.clipboard.readText());
    }

    pages["/"] = `<!doctype html><html lang="en"><head><title>Added</title>${snippet}</head><body><h1>Added</h1></body></html>`;
    const visit = await visitor.newPage();
    const accepted = visit.waitForResponse((res) => res.url().endsWith("/v1/events"));
    await visit.goto(site.origin);
    expect((await accepted).status()).toBe(204);
    await page.reload();
    await expect(row).not.toContainText("Nothing yet");

    // Settings can be changed, and the default banner text is not stored.
    await page.getByLabel("Name", { exact: true }).fill("Renamed here");
    await page.getByLabel("Button color").fill("#aa3300");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Install on Renamed here" })).toBeVisible();
    const [stored] = query("SELECT name, banner, consent_mode FROM sites WHERE public_key = ?", key);
    expect(stored).toMatchObject({ name: "Renamed here", consent_mode: "record", banner: expect.stringContaining("#aa3300") });

    // The local database can be busy for a moment, and then it takes another press.
    await expect(async () => {
      const archive = page.getByRole("button", { name: "Save and archive" });
      if (await archive.isVisible()) await archive.click();
      await expect(row).toContainText("(archived)", { timeout: 2000 });
    }).toPass();
  } finally {
    site.close();
  }
});

test("the use of the free plan is shown", async ({ admin }) => {
  const page = await admin.newPage();
  await page.goto("/sites");
  for (const [name, limit] of [["Replays stored", "10 GB"], ["Database", "500 MB"], ["Replays received today", "300 MB"]]) {
    await expect(page.locator(".usage > div", { hasText: name })).toContainText(`of ${limit}`);
  }
});

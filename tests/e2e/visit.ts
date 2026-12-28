import { type BrowserContext, expect, type Page, test as base } from "@playwright/test";
import { SAMPLE } from "../../scripts/local.ts";
import { query } from "../harness.ts";

export { expect };

/** Gives each test a visitor: a fresh browser that does not say it is automated. */
export const test = base.extend<{ visitor: BrowserContext }>({
  visitor: async ({ browser }, use) => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
    });
    await use(context);
    await context.close();
  },
});

/** Open a page of the sample site and wait until its page view is accepted. Returns the session ID. */
export async function visit(page: Page, path = "/"): Promise<string> {
  const accepted = page.waitForResponse((res) => res.url().endsWith("/v1/events"));
  await page.goto(`${SAMPLE}${path}`);
  const response = await accepted;
  expect(response.status()).toBe(204);
  return response.request().postDataJSON().session.id;
}

export const pageviewsOf = (sessionId: string) =>
  query("SELECT id, path, is_entry FROM pageviews WHERE session_id = ? ORDER BY started_at", sessionId);

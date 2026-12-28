import { type BrowserContext, expect, type Page, test as base } from "@playwright/test";
import { gunzipSync } from "node:zlib";
import { SAMPLE } from "../../scripts/local.ts";
import { DASHBOARD, query, storedFiles } from "../harness.ts";

export { expect };

/**
 * `visitor` is a fresh browser that does not say it is automated. `admin` is a
 * browser signed in to the dashboard, as Cloudflare Access would do it.
 */
export const test = base.extend<{ visitor: BrowserContext; admin: BrowserContext }>({
  admin: async ({ browser }, use) => {
    const context = await browser.newContext({
      baseURL: DASHBOARD,
      extraHTTPHeaders: { "cf-access-jwt-assertion": process.env.E2E_ACCESS_TOKEN! },
    });
    await use(context);
    await context.close();
  },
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

/** All stored chunks of a session as text, in order. */
export const chunksOf = (sessionId: string) =>
  storedFiles(`replays/sample/${sessionId}/`).map(({ key, body }) => ({
    key, text: (key.endsWith(".gz") ? gunzipSync(body) : body).toString(),
  }));

/** Open a page as `visit` does, and wait until the recorder has sent the page's first snapshot. */
export async function recordedVisit(page: Page, path = "/"): Promise<string> {
  const sessionId = await visit(page, path);
  await expect(async () => {
    // Makes the recorder send what it has, as it does when a page closes.
    await page.evaluate(() => dispatchEvent(new Event("pagehide")));
    expect(chunksOf(sessionId).length).toBeGreaterThan(0);
  }).toPass();
  return sessionId;
}

/** Leave the page, and wait until a chunk holding `text` has arrived. */
export async function leave(page: Page, sessionId: string, text: string) {
  await page.goto("about:blank");
  await expect(() => expect(chunksOf(sessionId).map((chunk) => chunk.text).join("\n")).toContain(text)).toPass();
}

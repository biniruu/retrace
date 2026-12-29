import { type BrowserContext, expect, type Page, type Request, test as base } from "@playwright/test";
import { gunzipSync } from "node:zlib";
import type { SiteConfig } from "../../packages/shared/src/index.ts";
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

/** Change the site's config, for this page only. */
export const withConfig = (page: Page, changes: Partial<SiteConfig>) =>
  page.route("**/v1/config/**", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), ...changes } });
  });

/** Run in the page once it is read, and hold the tracker back until then. */
export async function changePage<Value>(page: Page, change: (value: Value) => void, value: Value) {
  // The script also runs in a blank iframe that rrweb makes, which has no <main>.
  await page.addInitScript(`document.addEventListener("DOMContentLoaded", () => {
    if (!document.querySelector("main")) return;
    (${change})(${JSON.stringify(value)});
    document.documentElement.dataset.changed = "";
  })`);
  await page.route("**/r.js", async (route) => {
    await page.waitForSelector("[data-changed]", { state: "attached" });
    await route.continue();
  });
}

const pageviewIn = (req: Request): string | undefined => {
  if (!req.url().endsWith("/v1/events") || req.method() !== "POST") return;
  return req.postDataJSON()?.events.find((event: { type: string }) => event.type === "pageview")?.id;
};
/** The page views each page has sent anything about. */
const sentBy = new WeakMap<Page, Set<string>>();

/** Open a page of the sample site and wait until its page view is accepted. Returns the IDs of the session and page view. */
async function open(page: Page, path: string) {
  const sent = sentBy.get(page) ?? new Set();
  if (!sentBy.has(page)) {
    sentBy.set(page, sent);
    page.on("request", (req) => {
      const id = pageviewIn(req);
      if (id) sent.add(id);
    });
  }
  // The page before this one may still send its last batch, even after it has gone.
  const old = new Set(sent);
  const nextBatch = () => page.waitForRequest((req) => {
    const id = pageviewIn(req);
    return id !== undefined && !old.has(id);
  });
  const first = nextBatch();
  await page.goto(`${SAMPLE}${path}`);
  let request = await first;
  // The local database can be busy for a moment. The tracker then tries again.
  while ((await request.response())?.status() !== 204) request = await nextBatch();
  return { session: request.postDataJSON().session.id as string, pageview: pageviewIn(request)! };
}

/** Open a page of the sample site and wait until its page view is accepted. Returns the session ID. */
export const visit = async (page: Page, path = "/"): Promise<string> => (await open(page, path)).session;

export const pageviewsOf = (sessionId: string) =>
  query("SELECT id, path, is_entry FROM pageviews WHERE session_id = ? ORDER BY started_at", sessionId);

/** All stored chunks of a session as text, in order. */
export const chunksOf = (sessionId: string) =>
  storedFiles(`replays/sample/${sessionId}/`).map(({ key, body }) => ({
    key, text: (key.endsWith(".gz") ? gunzipSync(body) : body).toString(),
  }));

/** Have the tracker send what it has, as it does when a page closes. */
export const sendNow = (page: Page) => page.evaluate(() => dispatchEvent(new Event("pagehide")));

/** Open a page as `visit` does, and wait until the recorder has sent the page's first snapshot. */
export async function recordedVisit(page: Page, path = "/"): Promise<string> {
  const { session: sessionId, pageview } = await open(page, path);
  await expect(async () => {
    await sendNow(page);
    expect(chunksOf(sessionId).filter(({ key }) => key.includes(pageview)).length).toBeGreaterThan(0);
  }).toPass();
  return sessionId;
}

/**
 * Leave the page once `check` passes. The two local Workers share one database
 * file, which can refuse a change while the other uses it. A page that has gone
 * cannot send again, so everything has to be stored before.
 */
export async function leaveOnce(page: Page, check: () => void) {
  await expect(async () => {
    await sendNow(page);
    check();
  }).toPass();
  await page.goto("about:blank");
}

/** Leave the page once a chunk holding `text` has arrived. */
export const leave = (page: Page, sessionId: string, text: string) =>
  leaveOnce(page, () => expect(chunksOf(sessionId).map((chunk) => chunk.text).join("\n")).toContain(text));

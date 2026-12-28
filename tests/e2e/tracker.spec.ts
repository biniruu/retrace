import type { Page } from "@playwright/test";
import { SAMPLE } from "../../scripts/local.ts";
import { query } from "../harness.ts";
import { expect, pageviewsOf, test, visit } from "./visit.ts";

const MINUTE = 60_000;

/** Every request to the ingest Worker's `/v1/`, from now on. */
function watchRequests(page: Page) {
  const sent: { path: string; at: number; body: string }[] = [];
  page.on("request", (req) => {
    const { pathname, port } = new URL(req.url());
    if (port === "3002" && pathname.startsWith("/v1/")) sent.push({ path: pathname, at: Date.now(), body: req.postData() ?? "" });
  });
  return { all: sent, to: (part: string) => sent.filter(({ path }) => path.startsWith(`/v1/${part}`)) };
}

/** Uncaught errors in the page, from now on. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

const answer = (status: number) => ({ status, headers: { "access-control-allow-origin": "*" } });
const totalsOf = (sessionId: string) =>
  query("SELECT active_ms, max_scroll_pct, doc_w, doc_h FROM pageviews WHERE session_id = ? ORDER BY started_at", sessionId);

test("a visit is stored without its query string or fragment", async ({ visitor }) => {
  const page = await visitor.newPage();
  const sent: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).port === "3002") sent.push(req.url(), JSON.stringify(req.headers()), req.postData() ?? "");
  });
  const sessionId = await visit(page, "/?email=x@example.test#top");

  expect(pageviewsOf(sessionId)).toEqual([{ id: expect.any(String), path: "/", is_entry: 1 }]);
  const rows = [...query("SELECT * FROM sessions"), ...query("SELECT * FROM pageviews")];
  for (const text of [JSON.stringify(rows), sent.join("\n")]) expect(text).not.toMatch(/example\.test|#top/);
});

test.describe("starting safely", () => {
  /** Load the page in a state where the tracker must do nothing, and check that it does. */
  async function expectQuiet(page: Page, configRequests: number) {
    const sent = watchRequests(page);
    const errors = watchErrors(page);
    await page.route("**/r.js", (route) => route.abort());
    await page.goto(SAMPLE);
    const globals = () => page.evaluate(() => Object.getOwnPropertyNames(window).sort());
    const without = await globals();

    await page.unroute("**/r.js");
    await page.goto(SAMPLE);
    await expect.poll(async () => (await globals()).length).toBe(without.length + 1);
    expect(await globals()).toEqual([...without, "retrace"].sort());
    await page.waitForTimeout(500);
    await page.goto("about:blank");
    expect(sent.to("config")).toHaveLength(configRequests);
    expect(sent.all).toHaveLength(configRequests);
    expect(errors).toEqual([]);
  }

  test("automation is not tracked", async ({ browser }) => {
    const context = await browser.newContext();
    await expectQuiet(await context.newPage(), 0);
    await context.close();
  });

  for (const [name, status] of [["missing", 404], ["failing", 500]] as const) {
    test(`nothing is collected when the config is ${name}`, async ({ visitor }) => {
      const page = await visitor.newPage();
      await page.route("**/v1/config/**", (route) => route.fulfill(answer(status)));
      await expectQuiet(page, 1);
    });
  }

  test("nothing is collected when the config is not reached or not understood", async ({ visitor }) => {
    for (const respond of ["abort", "garbage"]) {
      const page = await visitor.newPage();
      await page.route("**/v1/config/**", (route) =>
        respond === "abort" ? route.abort() : route.fulfill({ ...answer(200), body: "<html>" }));
      await expectQuiet(page, 1);
    }
  });

  test("an internal error stays inside", async ({ visitor }) => {
    const page = await visitor.newPage();
    await page.addInitScript(() => {
      Storage.prototype.setItem = () => { throw new Error("storage is broken"); };
    });
    await expectQuiet(page, 1);
  });

  test("a page inside another page is not tracked", async ({ visitor }) => {
    const page = await visitor.newPage();
    const sent = watchRequests(page);
    const sessionId = await visit(page);
    await page.evaluate(() => {
      const frame = document.createElement("iframe");
      frame.src = "/?inside";
      document.body.append(frame);
      return new Promise((resolve) => frame.addEventListener("load", resolve));
    });
    await page.waitForTimeout(500);
    expect(sent.to("config")).toHaveLength(1);
    expect(pageviewsOf(sessionId)).toHaveLength(1);
  });
});

test.describe("sessions and page views", () => {
  test("a second page in the same tab joins the session, and a new tab starts its own", async ({ visitor }) => {
    const page = await visitor.newPage();
    const first = await visit(page);
    expect(await visit(page, "/?again")).toBe(first);
    await expect.poll(() => pageviewsOf(first).map((row) => row.is_entry)).toEqual([1, 0]);
    expect(await visit(await visitor.newPage())).not.toBe(first);

    // A tab opened by a script starts with a copy of this tab's storage.
    const popup = visitor.waitForEvent("page");
    await page.evaluate(() => void window.open("/?popup"));
    const opened = await popup;
    const sent = await opened.waitForRequest((req) => req.url().endsWith("/v1/events"));
    expect(sent.postDataJSON().session.id).not.toBe(first);
  });

  test("a session ends after 30 minutes without input", async ({ visitor }) => {
    const page = await visitor.newPage();
    await page.clock.install();
    const first = await visit(page);
    await page.clock.fastForward(29 * MINUTE);
    await page.mouse.move(100, 100);
    await page.clock.runFor(10_000);

    // Exactly 30 minutes after the last input, on the same page.
    await page.clock.fastForward(30 * MINUTE);
    const next = page.waitForRequest((req) => req.url().endsWith("/v1/events") && !req.postData()!.includes(first));
    await page.mouse.move(200, 200);
    const second = (await next).postDataJSON();
    expect(second.events[0]).toMatchObject({ type: "pageview", isEntry: true });
    expect(second.events[0].activeMs).toBeLessThan(1000);
    expect(pageviewsOf(first)).toHaveLength(1);

    // And between two pages: the time since the last input is remembered.
    await page.clock.fastForward(29 * MINUTE);
    expect(await visit(page, "/?soon")).toBe(second.session.id);
    await page.goto("about:blank");
    await page.clock.fastForward(30 * MINUTE);
    expect(await visit(page, "/?late")).not.toBe(second.session.id);
  });

  test("the back button makes a new page view", async ({ visitor }) => {
    const page = await visitor.newPage();
    const sessionId = await visit(page);
    await visit(page, "/?second");
    await page.goBack();
    await expect.poll(() => pageviewsOf(sessionId)).toHaveLength(3);

    // The same, for a page that the browser kept loaded. This browser does not
    // keep pages while it is being controlled, so its event is sent by hand.
    await page.evaluate(() => {
      dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await expect.poll(() => pageviewsOf(sessionId)).toHaveLength(4);
    expect(new Set(pageviewsOf(sessionId).map((row) => row.id)).size).toBe(4);
  });

  test("time counts only while the page is visible and in use", async ({ visitor }) => {
    const page = await visitor.newPage();
    await page.clock.install();
    const sessionId = await visit(page);
    await page.clock.pauseAt(Date.now() + 1000);
    let start = 0;
    const expectActive = async (ms: number) => {
      await page.evaluate(() => dispatchEvent(new Event("pagehide")));
      await expect.poll(() => Number(totalsOf(sessionId)[0].active_ms) - start).toBe(ms);
    };
    const show = (state: string) => page.evaluate((value) => {
      Object.defineProperty(document, "visibilityState", { value, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);

    // The clock stands still, so what has been counted so far does not change.
    const first = page.waitForResponse((res) => res.url().endsWith("/v1/events"));
    await page.mouse.move(5, 5);
    await page.evaluate(() => dispatchEvent(new Event("pagehide")));
    await first;
    start = Number(totalsOf(sessionId)[0].active_ms);
    await page.mouse.move(10, 10);
    await page.clock.runFor(20_000);
    await expectActive(20_000);
    // Input keeps it going. It then ends 30 seconds after the last one.
    await page.mouse.move(20, 20);
    await page.clock.runFor(5 * MINUTE);
    await expectActive(50_000);
    // Nothing counts while hidden.
    await page.mouse.move(30, 30);
    await page.clock.runFor(5000);
    await show("hidden");
    await page.clock.runFor(20_000);
    await show("visible");
    await page.clock.runFor(2000);
    await expectActive(57_000);
  });

  test("how far a page was seen, and its size, are stored", async ({ visitor }) => {
    const page = await visitor.newPage();
    await page.setViewportSize({ width: 800, height: 500 });
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
      const main = document.querySelector("main");
      if (main) main.style.height = "2000px";
    }));
    await page.route("**/r.js", async (route) => {
      await page.waitForSelector("main");
      await route.continue();
    });
    const sessionId = await visit(page);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);
    expect(totalsOf(sessionId)).toEqual([
      { active_ms: expect.any(Number), max_scroll_pct: Math.round((500 / height) * 100), doc_w: 800, doc_h: height },
    ]);
    await page.evaluate(() => scrollTo(0, 750));
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)));
    await page.evaluate(() => scrollTo(0, 0));
    await page.goto("about:blank");
    await expect.poll(() => totalsOf(sessionId)[0].max_scroll_pct).toBe(Math.round((1250 / height) * 100));
  });
});

test.describe("sending", () => {
  test("new events go every 10 seconds, and nothing goes without them", async ({ visitor }) => {
    const page = await visitor.newPage();
    await page.clock.install();
    const sent = watchRequests(page);
    await visit(page);
    await page.clock.pauseAt(Date.now() + 1000);
    const before = sent.to("events").length;
    await page.mouse.move(10, 10);
    await page.clock.runFor(7000);
    expect(sent.to("events")).toHaveLength(before);
    await page.clock.runFor(3000);
    await expect.poll(() => sent.to("events").length).toBe(before + 1);

    // Active time grows for 30 seconds after the last input, then nothing changes.
    for (let i = 0; i < 6; i++) { await page.clock.runFor(10_000); await page.waitForTimeout(100); }
    const quiet = sent.to("events").length;
    for (let i = 0; i < 3; i++) { await page.clock.runFor(10_000); await page.waitForTimeout(100); }
    expect(sent.to("events")).toHaveLength(quiet);
  });

  for (const [name, respond, tries] of [
    ["a server error", 500, 4], ["no connection", 0, 4], ["a refusal", 404, 1],
  ] as const) {
    test(`after ${name}, a batch is tried ${tries} time${tries > 1 ? "s" : ""}`, async ({ visitor }) => {
      const page = await visitor.newPage();
      await page.clock.install();
      const sent = watchRequests(page);
      const errors = watchErrors(page);
      await page.route("**/v1/events", (route) => (respond ? route.fulfill(answer(respond)) : route.abort()));
      await page.goto(SAMPLE);
      await expect.poll(() => sent.to("events").length).toBe(1);
      const body = sent.to("events")[0].body;
      const sameBatch = () => sent.to("events").filter((request) => request.body === body).length;
      // The waits are 1, 4 and 15 seconds.
      for (const [wait, expected] of [[500, 1], [600, 2], [4000, 3], [15_000, 4]] as const) {
        await page.waitForTimeout(100);
        await page.clock.runFor(wait);
        await page.waitForTimeout(100);
        expect(sameBatch()).toBe(Math.min(expected, tries));
      }
      await page.mouse.move(10, 10);
      await page.clock.runFor(60_000);
      expect(sameBatch()).toBe(tries);
      // A refusal ends everything. Otherwise later batches still get their turn.
      if (tries === 1) expect(sent.to("events")).toHaveLength(1);
      else expect(sent.to("events").length).toBeGreaterThan(tries);
      expect(sent.to("replay")).toHaveLength(0);
      expect(errors).toEqual([]);
    });
  }

  test("closing the page still delivers what was new", async ({ visitor }) => {
    const page = await visitor.newPage();
    const sessionId = await visit(page);
    await page.mouse.move(10, 10);
    await page.waitForTimeout(1200);
    await page.close();
    await expect.poll(() => Number(totalsOf(sessionId)[0].active_ms)).toBeGreaterThan(1000);
  });
});

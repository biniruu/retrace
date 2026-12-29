import type { Page } from "@playwright/test";
import { INGEST, SAMPLE } from "../../scripts/local.ts";
import { query } from "../harness.ts";
import { changePage, chunksOf, expect, recordedVisit, sendNow, test, visit, withConfig } from "./visit.ts";

const FULL_SNAPSHOT = 2;

/** Wait until something in the page is in a stored chunk, letting 10 seconds pass at a time. */
async function recorded(page: Page, sessionId: string, text: string) {
  await expect(async () => {
    await page.clock.runFor(10_000);
    expect(JSON.stringify(chunksOf(sessionId))).toContain(text);
  }).toPass();
}

test("what a visitor types and the query string are in no chunk", async ({ visitor }) => {
  const page = await visitor.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    // The local database can be busy for a moment. The Worker then answers 500 and
    // the tracker sends the same again. If it never arrives, the checks below fail.
    if (message.location().url.startsWith(`${INGEST}/v1/`) && message.text().includes("status of 500")) return;
    problems.push(message.text());
  });
  await page.clock.install();
  // Fields that rrweb's own "mask all inputs" would leave readable.
  // The script also runs in a blank iframe that rrweb makes, which has no <main>.
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.querySelector("main")?.insertAdjacentHTML("beforeend", `<section id="extra">
        <input type="hidden" name="user" value="zebra-hidden" />
        <input id="cleared" value="zebra-prefilled" />
        <textarea id="cleared-area">zebra-prefilled-area</textarea>
        <select id="choice"><option>One</option><option value="zebra-option">Two</option></select>
        <input type="file" id="file" />
        <input type="password" id="password" />
        <p contenteditable id="editable">Write here</p>
        <img alt="" src="data:," data-page="?email=zebra@example.test" />
      </section>`);
      for (const field of document.querySelectorAll<HTMLInputElement>("#cleared, #cleared-area")) field.value = "";
    });
  });
  // Hold the tracker back until they are there, so they are in the first snapshot.
  await page.route("**/r.js", async (route) => {
    await page.waitForSelector("#extra", { state: "attached" });
    await route.continue();
  });

  const sessionId = await visit(page, "/?email=zebra@example.test&next=/a/b#zebra-fragment");
  await recorded(page, sessionId, "Growing ferns indoors");

  await page.getByLabel("Name").fill("zebra-name");
  await page.getByLabel("Email").pressSequentially("zebra@typed.test");
  await page.getByRole("textbox", { name: "Question" }).fill("zebra-question");
  await page.locator("#password").fill("zebra-password");
  await page.locator("#editable").fill("zebra-editable");
  await page.locator("#choice").selectOption({ label: "Two" });
  await page.locator("#file").setInputFiles({ name: "zebra-file.txt", mimeType: "text/plain", buffer: Buffer.from("x") });
  await page.getByRole("button", { name: "Show a tip" }).click();
  await recorded(page, sessionId, "Hide the tip");

  const chunks = chunksOf(sessionId);
  const events = chunks.flatMap((chunk) => JSON.parse(chunk.text));
  expect(events.filter((event) => event.type === FULL_SNAPSHOT)).toHaveLength(1);
  const text = chunks.map((chunk) => chunk.text).join("\n");
  // It is there, as asterisks.
  expect(text).toContain(`"${"*".repeat("zebra-question".length)}"`);
  // The one allowed match is part of the page: the list of options, not the choice made.
  expect(text.replaceAll("zebra-option", "")).not.toMatch(/zebra|example\.test|typed\.test/);
  expect(problems).toEqual([]);
});

const SECRETS = `
  <p class="rr-mask">zebra-class <b>zebra-nested</b></p>
  <div class="rr-block" title="zebra-title"><p>zebra-blocked</p><img alt="zebra-alt" src="data:," /></div>
  <p class="customer">zebra-selector</p>
  <div id="orders"><p>zebra-order</p></div>
  <p id="open">visible-text</p>`;

test("text in masked and blocked elements is in no chunk", async ({ visitor }) => {
  const page = await visitor.newPage();
  await page.clock.install();
  await withConfig(page, { maskSelectors: [".customer"], blockSelectors: ["#orders"] });
  await changePage(page, (html) => document.querySelector("main")!.insertAdjacentHTML("beforeend", html), SECRETS);
  const sessionId = await visit(page);
  await recorded(page, sessionId, "visible-text");
  // The same when the text arrives later.
  await page.evaluate((html) => {
    document.querySelector(".rr-mask b")!.textContent = "zebra-changed";
    document.querySelector("#orders")!.append("zebra-added");
    document.querySelector("main")!.insertAdjacentHTML("beforeend", html.replace("visible-text", "second-text"));
  }, SECRETS);
  await recorded(page, sessionId, "second-text");
  expect(JSON.stringify(chunksOf(sessionId))).not.toContain("zebra");
});

test("nothing is recorded with a masking selector that does not work", async ({ visitor }) => {
  for (const maskSelectors of [[".customer", "p:nope"], ["[title='open", ".customer"], [".customer /*"]]) {
    const page = await visitor.newPage();
    await page.clock.install();
    await withConfig(page, { maskSelectors });
    const recorder = page.waitForResponse(/recorder-/);
    const sessionId = await visit(page);
    await (await recorder).finished();
    await page.waitForTimeout(100);
    await page.clock.runFor(30_000);
    await page.goto("about:blank");
    await page.waitForTimeout(100);
    expect(chunksOf(sessionId), maskSelectors.join()).toEqual([]);
  }
});

test("chunks are compressed, numbered in order, and the last one arrives when the page closes", async ({ visitor }) => {
  const page = await visitor.newPage();
  await page.clock.install();
  const sessionId = await visit(page);
  await recorded(page, sessionId, "Growing ferns indoors");
  await page.getByRole("button", { name: "Show a tip" }).click();
  await page.goto("about:blank");

  await expect(() => expect(chunksOf(sessionId)).toHaveLength(2)).toPass();
  const [{ id }] = query("SELECT id FROM pageviews WHERE session_id = ?", sessionId);
  const folder = `replays/sample/${sessionId}/${id}`;
  const chunks = chunksOf(sessionId);
  expect(chunks.map((chunk) => chunk.key)).toEqual([`${folder}/00000.gz`, `${folder}/00001.json`]);
  expect(chunks[1].text).toContain("Hide the tip");
});

test("nothing is recorded before the events are accepted, or after a refusal", async ({ visitor }) => {
  const page = await visitor.newPage();
  await page.clock.install();
  const requests: string[] = [];
  page.on("request", (req) => requests.push(new URL(req.url()).pathname));
  const sent = (part: string) => requests.filter((path) => path.includes(part)).length;

  await page.route("**/v1/events", (route) => route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" } }));
  await page.goto(SAMPLE);
  await expect(() => expect(sent("/v1/events")).toBe(1)).toPass();
  await page.clock.runFor(30_000);
  expect(sent("recorder-")).toBe(0);

  await page.unroute("**/v1/events");
  await page.route("**/v1/replay/**", (route) => route.fulfill({ status: 413, headers: { "access-control-allow-origin": "*" } }));
  await visit(page);
  await expect(async () => {
    await page.clock.runFor(10_000);
    expect(sent("/v1/replay/")).toBe(1);
  }).toPass();
  // Let the refusal arrive, then give the page something new to record.
  await page.waitForTimeout(200);
  await page.getByRole("button", { name: "Show a tip" }).click();
  await page.clock.runFor(30_000);
  await page.goto("about:blank");
  expect(sent("/v1/replay/")).toBe(1);
});

test.describe("limits", () => {
  const MINUTE = 60_000;

  /** How many chunks there are, once those on their way have arrived. */
  async function settled(page: Page, sessionId: string) {
    let count = -1;
    await expect(async () => {
      count = chunksOf(sessionId).length;
      await page.waitForTimeout(400);
      expect(chunksOf(sessionId)).toHaveLength(count);
    }).toPass();
    return count;
  }

  /** A page that changes by itself every second, as one with a carousel does. */
  async function visitMovingPage(page: Page) {
    await page.clock.install();
    await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
      const main = document.querySelector("main");
      let count = 0;
      if (main) setInterval(() => { main.dataset.count = String(count++); }, 1000);
    }));
    const sessionId = await visit(page);
    await recorded(page, sessionId, "Growing ferns indoors");
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 1000);
    await settled(page, sessionId);
    return sessionId;
  }

  /** Let time pass in steps, so that each chunk can be sent. */
  async function pass(page: Page, ms: number, step = 10_000) {
    for (let passed = 0; passed < ms; passed += step) {
      await page.clock.runFor(step);
      await page.waitForTimeout(15);
    }
    await page.waitForTimeout(200);
  }

  const snapshots = (sessionId: string) =>
    chunksOf(sessionId).flatMap((chunk) => JSON.parse(chunk.text)).filter((event) => event.type === FULL_SNAPSHOT).length;

  test("a chunk goes early at 200 KB", async ({ visitor }) => {
    const page = await visitor.newPage();
    const sessionId = await visitMovingPage(page);
    const before = await settled(page, sessionId);
    const add = (chars: number) => page.evaluate((length) => {
      const text = document.createElement("p");
      text.textContent = "fern ".repeat(length / 5);
      document.body.append(text);
    }, chars);
    await add(100_000);
    await page.waitForTimeout(300);
    expect(chunksOf(sessionId)).toHaveLength(before);
    await add(101_000);
    await expect.poll(() => chunksOf(sessionId).length).toBe(before + 1);
  });

  test("recording pauses after 5 minutes without input, and starts again with a new snapshot", async ({ visitor }) => {
    const page = await visitor.newPage();
    const sessionId = await visitMovingPage(page);
    await page.mouse.move(10, 10);
    const now = () => page.evaluate(() => Date.now());
    // By the time in the events: a chunk that had to be sent again arrives late.
    const last = () => Math.max(...chunksOf(sessionId).flatMap((chunk) => JSON.parse(chunk.text)).map((event) => event.timestamp));
    await pass(page, 4 * MINUTE);
    const during = await now();
    await pass(page, 1.5 * MINUTE);
    const paused = await now();
    await pass(page, 5 * MINUTE);
    const count = await settled(page, sessionId);
    expect(last()).toBeGreaterThan(during);
    expect(last()).toBeLessThan(paused);
    expect(snapshots(sessionId)).toBe(1);

    await page.mouse.move(20, 20);
    await pass(page, 20_000);
    // A chunk that the server could not store is sent again later, by the same clock.
    for (let tries = 0; tries < 6 && snapshots(sessionId) < 2; tries++) await pass(page, 10_000);
    expect(chunksOf(sessionId).length).toBeGreaterThan(count);
    expect(snapshots(sessionId)).toBe(2);
  });

  test("recording stops 60 minutes after the session began, and events continue", async ({ visitor }) => {
    const page = await visitor.newPage();
    const sessionId = await visitMovingPage(page);
    for (let minute = 0; minute < 56; minute += 4) {
      await page.mouse.move(minute, 10);
      await page.clock.fastForward(4 * MINUTE);
    }
    await page.mouse.move(100, 10);
    await pass(page, MINUTE);
    const before = await settled(page, sessionId);
    // A chunk that the server could not store is sent again later, by the same clock.
    for (let tries = 0; tries < 6 && chunksOf(sessionId).length === before; tries++) await pass(page, 10_000);
    expect(chunksOf(sessionId).length).toBeGreaterThan(before);

    await page.clock.fastForward(4 * MINUTE);
    await pass(page, 20_000);
    const after = await settled(page, sessionId);
    await page.mouse.move(200, 10);
    await pass(page, MINUTE);
    // Nor does the next page of the same session record.
    expect(await visit(page, "/?next")).toBe(sessionId);
    await pass(page, 20_000);
    await page.goto("about:blank");
    await page.waitForTimeout(200);
    expect(chunksOf(sessionId)).toHaveLength(after);
    expect(query("SELECT pageview_count FROM sessions WHERE id = ?", sessionId)).toEqual([{ pageview_count: 2 }]);
  });

  test("recording stops at 20 MB, and events continue", async ({ visitor }) => {
    const page = await visitor.newPage();
    const sessionId = await visitMovingPage(page);
    // What the server answers then. That it does is checked in tests/workers/replay.ts.
    await page.route("**/v1/replay/**", (route) => route.fulfill({ status: 413, headers: { "access-control-allow-origin": "*" } }));
    const before = await settled(page, sessionId);
    const requests: string[] = [];
    page.on("request", (req) => requests.push(req.url()));
    await page.mouse.move(10, 10);
    // Time for the first refusal to arrive.
    await pass(page, 10_000);
    await pass(page, MINUTE);
    expect(chunksOf(sessionId)).toHaveLength(before);
    expect(requests.filter((url) => url.includes("/v1/replay/"))).toHaveLength(1);
    expect(requests.filter((url) => url.endsWith("/v1/events")).length).toBeGreaterThan(1);
  });
});

test("a last chunk that fails is sent again if the page was only hidden", async ({ visitor }) => {
  const page = await visitor.newPage();
  const sessionId = await recordedVisit(page);
  await page.route("**/v1/replay/**", (route) => route.fulfill({ status: 500 }), { times: 1 });
  await page.evaluate(() => { document.querySelector("h1")!.textContent = "Still here"; });
  await page.waitForTimeout(100);
  await sendNow(page);
  await expect.poll(() => chunksOf(sessionId).map((chunk) => chunk.text).join("\n")).toContain("Still here");
});

import type { Page } from "@playwright/test";
import { gunzipSync } from "node:zlib";
import { SAMPLE } from "../../scripts/local.ts";
import { query, storedFiles } from "../harness.ts";
import { expect, test, visit } from "./visit.ts";

const FULL_SNAPSHOT = 2;

/** All chunks of a session as text, in order. */
const chunksOf = (sessionId: string) =>
  storedFiles(`replays/sample/${sessionId}/`).map(({ key, body }) => ({
    key, text: (key.endsWith(".gz") ? gunzipSync(body) : body).toString(),
  }));

/** Wait until something in the page is in a stored chunk, letting 10 seconds pass at a time. */
async function recorded(page: Page, sessionId: string, text: string) {
  await expect(async () => {
    await page.clock.runFor(10_000);
    expect(chunksOf(sessionId).map((chunk) => chunk.text).join("\n")).toContain(text);
  }).toPass();
}

test("what a visitor types and the query string are in no chunk", async ({ visitor }) => {
  const page = await visitor.newPage();
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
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

import type { BrowserContext, Page } from "@playwright/test";
import { gunzipSync } from "node:zlib";
import { query, storedFiles } from "../harness.ts";
import { changePage, chunksOf, expect, test, visit } from "./visit.ts";

// Blocks a release: see SPEC.md section 11. What each consent mode may send is
// in consent.spec.ts, and `pnpm test:privacy` runs both.

/** Every type of field, and a value that no page or test uses otherwise. */
const FIELDS: [html: string, value: string][] = [
  ['<input type="text" />', "quokka-text"],
  ["<input />", "quokka-untyped"],
  ['<input type="search" />', "quokka-search"],
  ['<input type="email" />', "quokka@mail.test"],
  ['<input type="password" />', "quokka-password"],
  ['<input type="tel" />', "+31 6 9182 7364"],
  ['<input type="url" />', "https://quokka.test/?a=quokka-url"],
  ['<input type="number" />', "918273645"],
  ['<input type="date" />', "1987-06-05"],
  ['<input type="datetime-local" />', "1986-07-08T09:10"],
  ['<input type="month" />', "1985-08"],
  ['<input type="week" />', "1984-W33"],
  ['<input type="time" />', "04:37"],
  ['<input type="color" />', "#a1b2c3"],
  ['<input type="range" min="0" max="999999" />', "736251"],
  ['<input type="made-up" />', "quokka-unknown-type"],
  ['<input type="TEXT" autocomplete="name" />', "quokka-capitals"],
  ["<textarea></textarea>", "quokka-textarea"],
  ['<p contenteditable="true">.</p>', "quokka-editable"],
  ['<p contenteditable="plaintext-only">.</p>', "quokka-plaintext"],
  ['<div contenteditable><p><b>rich</b></p></div>', "quokka-rich"],
];
const IN_ADDRESS = ["quokka-query", "quokka-fragment", "quokka-link"];
const SECRETS = [...FIELDS.map(([, value]) => value), ...IN_ADDRESS, "quokka-file", "quokka-choice", "quokka"];

/** Everything stored for any visit: each row of each table, and each chunk. */
function everythingStored(): string {
  const tables = query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((table) => table.name);
  const rows = tables.flatMap((table) => query(`SELECT * FROM "${table}"`)).map((row) => JSON.stringify(row));
  const chunks = storedFiles("").map(({ key, body }) => `${key} ${key.endsWith(".gz") ? gunzipSync(body) : body}`);
  return [...rows, ...chunks].join("\n");
}

const leaked = (text: string) => SECRETS.filter((secret) => text.includes(secret));

/** Fill in every field, as a visitor would, on a page whose address holds secrets too. */
async function fillInEverything(context: BrowserContext): Promise<{ page: Page; sessionId: string; sent: string }> {
  const page = await context.newPage();
  const requests: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).port === "3002") requests.push(req.url(), JSON.stringify(req.headers()), req.postData() ?? "");
  });
  await changePage(page, (html) => document.querySelector("main")!.insertAdjacentHTML("beforeend", html), `
    <form id="fields">${FIELDS.map(([html]) => html).join("\n")}
      <select><option>One</option><option>quokka-choice-on-the-page</option></select>
      <input type="file" /> <a href="/?user=quokka-link#quokka-link">Link</a>
    </form><p id="last">The end</p>`);
  const sessionId = await visit(page, "/?email=quokka-query&next=/a/quokka-query#quokka-fragment");
  // Record first, then type, so that the typing itself is recorded.
  await expect(async () => {
    await page.evaluate(() => dispatchEvent(new Event("pagehide")));
    expect(JSON.stringify(chunksOf(sessionId))).toContain("The end");
  }).toPass();
  const fields = page.locator("#fields > :is(input:not([type=file]), textarea, [contenteditable])");
  expect(await fields.count()).toBe(FIELDS.length);
  for (const [i, [html, value]] of FIELDS.entries()) {
    const field = fields.nth(i);
    if (/type="(color|range)"/.test(html)) {
      await field.evaluate((element: HTMLInputElement, text) => {
        element.value = text;
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
      }, value);
    } else await field.fill(value);
    await field.click({ force: true });
  }
  await page.locator("#fields input[type=file]").setInputFiles({ name: "quokka-file.txt", mimeType: "text/plain", buffer: Buffer.from("quokka-file") });
  await page.evaluate(() => { document.querySelector("#last")!.textContent = "Filled in"; });
  await expect(async () => {
    await page.evaluate(() => dispatchEvent(new Event("pagehide")));
    expect(JSON.stringify(chunksOf(sessionId))).toContain("Filled in");
  }).toPass();
  return { page, sessionId, sent: requests.join("\n") };
}

// One after the other: the second one stores secrets on purpose.
test.describe.configure({ mode: "serial" });

test("nothing typed, chosen or in an address is stored or sent", async ({ visitor }) => {
  const { sessionId, sent } = await fillInEverything(visitor);
  // The list of options is part of the page, unlike the choice from it.
  const isAllowed = (text: string) => text.replaceAll("quokka-choice-on-the-page", "");
  expect(leaked(isAllowed(sent))).toEqual([]);
  expect(leaked(isAllowed(everythingStored()))).toEqual([]);
  // The search was not in vain: the visit is there, and so is the typing, as asterisks.
  expect(everythingStored()).toContain(sessionId);
  expect(JSON.stringify(chunksOf(sessionId))).toContain("*".repeat("quokka-textarea".length));
});

test("the same search finds what was typed once masking is turned off", async ({ visitor }) => {
  await visitor.route(/recorder-.*\.js$/, async (route) => {
    const response = await route.fetch();
    const code = await response.text();
    const broken = code.replace(/maskInputOptions:\{input:!0,textarea:!0,select:!0\}/, "maskInputOptions:{password:!1}");
    expect(broken).not.toBe(code);
    await route.fulfill({ response, body: broken });
  });
  const { page, sessionId } = await fillInEverything(visitor);
  const found = leaked(JSON.stringify(chunksOf(sessionId)));
  expect(found).toEqual(expect.arrayContaining(["quokka-text", "quokka@mail.test", "918273645", "1987-06-05", "quokka-textarea"]));
  // Clean up at once, because the other test searches everything that is stored.
  await page.evaluate(() => (window as unknown as { retrace: { consent: { decline(): void } } }).retrace.consent.decline());
  await expect.poll(() => chunksOf(sessionId)).toEqual([]);
});

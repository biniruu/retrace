import { DEAD_MS } from "../../packages/shared/src/index.ts";
import { query } from "../harness.ts";
import { changePage, expect, recordedVisit, sendNow, test, visit } from "./visit.ts";

const signalsOf = (sessionId: string) =>
  query("SELECT rage_count, dead_count, quick_back_count FROM sessions WHERE id = ?", sessionId)[0];

test("one visit with each signal counts each of them once", async ({ visitor }) => {
  const page = await visitor.newPage();
  await changePage(page, () => document.querySelector("main")!.insertAdjacentHTML("afterbegin", '<button id="broken">Broken</button>'), null);
  const sessionId = await visit(page);
  // `/index.html` is the same file at another address. If the local database was
  // busy, that visit took too long to be a quick look.
  await expect(async () => {
    expect(await visit(page, "/index.html")).toBe(sessionId);
    // Starting to record changes the page for a moment, which would look like an answer to a click.
    expect(await recordedVisit(page)).toBe(sessionId);
    expect(signalsOf(sessionId).quick_back_count).toBe(1);
  }).toPass();

  await page.locator("#broken").click();
  await page.waitForTimeout(DEAD_MS + 200);
  await page.getByText("Ferns like shade").click({ clickCount: 6, delay: 20 });
  await expect(async () => {
    await sendNow(page);
    expect(signalsOf(sessionId)).toEqual({ rage_count: 1, dead_count: 1, quick_back_count: 1 });
  }).toPass();
});

test("a click is dead only if nothing answers it in time", async ({ visitor }) => {
  const page = await visitor.newPage();
  await page.clock.install();
  await changePage(page, () => {
    const main = document.querySelector("main")!;
    main.style.minHeight = "3000px";
    main.insertAdjacentHTML("afterbegin", `<div id="cases">
      <button id="none">None</button> <div id="pointer" style="cursor: pointer">Pointer</div> <a id="empty" href="javascript:void 0">Empty</a>
      <button id="late">Late</button>
      <button id="soon">Soon</button> <button id="scrolls">Scrolls</button> <button id="focuses">Focuses</button>
      <label id="label" style="cursor: pointer"><input type="checkbox" />Label</label>
      <p id="plain">Text</p> <a id="mail" href="mailto:a@example.test">Mail</a> <a id="file" href="/index.html" download>File</a>
      </div>`);
    const on = (id: string, run: () => void) => document.getElementById(id)!.addEventListener("click", run);
    const change = () => { document.querySelector("#plain")!.className = String(Math.random()); };
    on("late", () => setTimeout(change, 1100));
    on("soon", () => setTimeout(change, 900));
    on("scrolls", () => scrollBy(0, 50));
    on("focuses", () => document.querySelector("input")!.focus());
    for (const id of ["mail", "file"]) document.getElementById(id)!.addEventListener("click", (event) => event.preventDefault());
  }, null);
  // Starting to record changes the page for a moment, which would look like an answer to the first click.
  const sessionId = await recordedVisit(page);
  const ids = ["none", "pointer", "empty", "late", "soon", "scrolls", "focuses", "label", "plain", "mail", "file"];
  for (const id of ids) {
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(50);
    await page.locator(`#${id}`).click();
    // A scroll is reported with the next frame.
    await page.waitForTimeout(50);
    await page.clock.runFor(3000);
  }
  await expect(async () => {
    await sendNow(page);
    const clicks = query<{ selector: string; is_dead: number }>("SELECT selector, is_dead FROM clicks WHERE session_id = ?", sessionId);
    for (const id of ids) expect(clicks.some(({ selector }) => selector.startsWith(`#${id}`)), id).toBe(true);
    expect(clicks.filter((click) => click.is_dead).map((click) => click.selector).sort()).toEqual(["#empty", "#late", "#none", "#pointer"]);
  }).toPass();
});

test("a link to a slow page is not dead", async ({ visitor }) => {
  const page = await visitor.newPage();
  await changePage(page, () => document.querySelector("main")!.insertAdjacentHTML("afterbegin", '<a id="slow" href="/index.html?slow">Slow</a>'), null);
  await page.route("**/index.html?slow", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, DEAD_MS * 1.5));
    await route.continue();
  });
  const sessionId = await visit(page);
  const arrived = page.waitForURL("**/index.html?slow");
  await page.locator("#slow").click();
  await arrived;
  await expect.poll(() => query("SELECT is_dead FROM clicks WHERE session_id = ?", sessionId)).toEqual([{ is_dead: 0 }]);
});

import { readdirSync } from "node:fs";
import { type Recording, type Row, saveRecording } from "../../demo/recordings.ts";
import { Person, VIEWPORTS, VISITS } from "../../demo/visits.ts";
import { root, SAMPLE } from "../../scripts/local.ts";
import { query } from "../harness.ts";
import { chunksOf, expect, sendNow, test } from "./visit.ts";

/** Set by `pnpm demo:record`. The visits then take as long as those of a person, and are kept for the demo. */
const isRecording = process.env.RECORD_DEMO === "true";

function recordingOf(sessionId: string): Recording {
  const rows = (table: string, by = "session_id") => query<Row>(`SELECT * FROM ${table} WHERE ${by} = ? ORDER BY rowid`, sessionId);
  const pageviews = rows("pageviews");
  const chunks = chunksOf(sessionId);
  const replays = pageviews.map(({ id }) => {
    const parts = chunks.filter(({ key }) => key.includes(String(id))).map(({ text }) => JSON.parse(text));
    return [id, parts.flat()];
  });
  return {
    session: rows("sessions", "id")[0], pageviews, clicks: rows("clicks"), events: rows("events"),
    move_grids: query<Row>("SELECT m.* FROM move_grids m JOIN pageviews p ON p.id = m.pageview_id WHERE p.session_id = ?", sessionId),
    replays: Object.fromEntries(replays),
  };
}

test("the scripted visits reach every page, and make every signal", () => {
  const files = readdirSync(`${root}apps/sample-site`, { recursive: true, encoding: "utf8" });
  const pages = files.filter((file) => file.endsWith(".html") && !file.includes("node_modules")).map((file) => `/${file.replace(/(index)?\.html$/, "")}`);
  expect([...new Set(VISITS.flatMap(({ paths }) => paths))].sort()).toEqual(pages.sort());
  expect(new Set(VISITS.flatMap(({ signals = [] }) => signals))).toEqual(new Set(["rage", "dead", "quick_back"]));
});

for (const { name, device, start, referrer, steps, paths, signals = [], events = [] } of VISITS) {
  test(`the sample site: ${name}`, async ({ browser }) => {
    if (isRecording) test.setTimeout(180_000);
    const context = await browser.newContext({ viewport: VIEWPORTS[device], hasTouch: device !== "desktop" });
    await context.addInitScript(() => Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }));
    const page = await context.newPage();
    let sessionId = "";
    let trackedPath = "";
    page.on("request", (request) => {
      if (request.method() !== "POST" || !request.url().endsWith("/v1/events")) return;
      const batch = request.postDataJSON();
      sessionId ||= batch.session.id;
      trackedPath = batch?.events[0].path ?? trackedPath;
    });
    // Without a person's pauses, a click could come before the tracker of the new page listens.
    const tracked = (path: string) => expect.poll(() => trackedPath).toBe(path);

    // The local database can be busy for a moment, so what was done is sent again until it is stored.
    const stored = async (clicks: number) => {
      const path = new URL(page.url()).pathname;
      await expect(async () => {
        await sendNow(page);
        expect(query("SELECT path FROM pageviews WHERE session_id = ? ORDER BY started_at", sessionId).at(-1)).toEqual({ path });
        expect(query("SELECT id FROM clicks WHERE session_id = ?", sessionId).length).toBeGreaterThanOrEqual(clicks);
        if (isRecording) expect(new Set(chunksOf(sessionId).map(({ key }) => key.split("/")[3])).size).toBe(query("SELECT id FROM pageviews WHERE session_id = ?", sessionId).length);
      }).toPass();
    };
    const person = new Person(page, device, { pace: isRecording ? 1 : 0, origin: SAMPLE, beforeLeaving: stored, afterArriving: tracked });
    await page.goto(`${SAMPLE}${start}`, { referer: referrer });
    await steps(person);
    await stored(person.clicks);

    expect(query("SELECT path FROM pageviews WHERE session_id = ? ORDER BY started_at", sessionId).map(({ path }) => path)).toEqual(paths);
    const [session] = query("SELECT device, referrer_host, utm_source, rage_count, dead_count, quick_back_count FROM sessions WHERE id = ?", sessionId);
    expect(session).toMatchObject({ device, referrer_host: referrer ? new URL(referrer).host : null, utm_source: new URLSearchParams(start.split("?")[1]).get("utm_source") });
    expect(["rage", "dead", "quick_back"].filter((signal) => Number(session[`${signal}_count`]) > 0)).toEqual(signals);
    expect(query("SELECT name FROM events WHERE session_id = ?", sessionId).map(({ name }) => name)).toEqual(events);
    await context.close();
    if (isRecording) saveRecording(name, recordingOf(sessionId));
  });
}

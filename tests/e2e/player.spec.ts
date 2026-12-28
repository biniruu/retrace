import type { Locator, Page } from "@playwright/test";
import { query, storedFiles } from "../harness.ts";
import { changePage, chunksOf, expect, leave, recordedVisit, sendNow, test, visit } from "./visit.ts";

const replayOf = (page: Page) => page.frameLocator("iframe[title='Recorded page']");
const position = (page: Page) => page.getByRole("slider", { name: "Position" });
const timeOf = async (page: Page) => Number(await position(page).inputValue());
const endOf = async (page: Page) => Number(await position(page).getAttribute("max"));

/** When each mark on the timeline is, in milliseconds from the start. */
async function marksIn(page: Page) {
  const end = await endOf(page);
  const marks = await page.locator(".track .mark").evaluateAll((all) =>
    all.map((mark) => ({ title: (mark as HTMLElement).title, share: Number.parseFloat((mark as HTMLElement).style.left) / 100 })));
  return marks.map(({ title, share }) => ({ title, at: share * end }));
}

/** Set the heading, and wait until that is stored. */
async function setHeading(page: Page, sessionId: string, text: string) {
  await page.evaluate((text) => { document.querySelector("h1")!.textContent = text; }, text);
  await expect(async () => {
    await sendNow(page);
    expect(chunksOf(sessionId).map((chunk) => chunk.text).join("\n")).toContain(text);
  }).toPass();
}

/** Let the player go to a place in the recording by its slider. */
const seek = (page: Page, time: number) => position(page).fill(String(Math.round(time)));

async function open(admin: { newPage(): Promise<Page> }, sessionId: string, more = "") {
  const page = await admin.newPage();
  await page.goto(`/replay?session=${sessionId}${more}`);
  await expect(position(page)).toBeVisible();
  return page;
}
/** Press a delete button and say yes. The local database can be busy for a moment, and then it takes another press. */
async function deleteWith(page: Page, name: string, isDone: () => Promise<void>) {
  page.on("dialog", (dialog) => dialog.accept());
  await expect(async () => {
    if (await button(page, name).isVisible()) await button(page, name).click();
    await isDone();
  }).toPass();
}
const button = (page: Page, name: string): Locator => page.getByRole("button", { name, exact: true });

test("a visit to three pages plays in order, and a missing chunk is a gap", async ({ visitor, admin }) => {
  const page = await visitor.newPage();
  const sessionId = await recordedVisit(page);
  await setHeading(page, sessionId, "First page");
  await recordedVisit(page, "/index.html?utm_source=2");
  await setHeading(page, sessionId, "Second, early");
  await page.waitForTimeout(400);
  await setHeading(page, sessionId, "Second, late");
  await recordedVisit(page, "/index.html?utm_source=3");
  await setHeading(page, sessionId, "Third page");
  await page.goto("about:blank");

  const player = await admin.newPage();
  await player.goto(`/replay?session=${sessionId}`);
  // Each heading as it comes, without the ones that are the same on every page.
  await player.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const look = () => {
      const text = document.querySelector("iframe")?.contentDocument?.querySelector("h1")?.textContent;
      if (text && text !== seen.at(-1) && text !== "Growing ferns indoors") seen.push(text);
      requestAnimationFrame(look);
    };
    look();
  });
  await expect(button(player, "Play again")).toBeVisible({ timeout: 15_000 });
  expect(await player.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(["First page", "Second, early", "Second, late", "Third page"]);
  await expect(player.getByText("Part of this recording is missing")).toBeHidden();

  // Lose the chunk with the early heading, as if it had never arrived.
  const lost = chunksOf(sessionId).find(({ text }) => text.includes("Second, early"))!.key;
  const [, , , pageview, file] = lost.split("/");
  expect(Number.parseInt(file, 10)).toBeGreaterThan(0);
  await admin.route(`**/chunks/${pageview}/${Number.parseInt(file, 10)}`, (route) => route.fulfill({ status: 404 }));
  const broken = await open(admin, sessionId);
  await expect(button(broken, "Play again")).toBeVisible({ timeout: 15_000 });
  await expect(replayOf(broken).getByRole("heading", { name: "Third page" })).toBeVisible();
  await expect(broken.getByText("Part of this recording is missing")).toBeVisible();
  await expect(broken.locator(".track .gap")).toHaveCount(1);
  expect(storedFiles(lost)).toHaveLength(1);
});

test("the player can be controlled by mouse and by keyboard", async ({ visitor, admin }) => {
  const visited = await visitor.newPage();
  await visited.clock.install();
  const sessionId = await recordedVisit(visited);
  // Something every second for a minute, then nothing for four, then a click.
  for (let second = 0; second < 60; second += 1) {
    await visited.mouse.move(100 + second, 200);
    await visited.clock.runFor(1000);
  }
  await visited.clock.runFor(200_000);
  await visited.getByRole("button", { name: "Show a tip" }).click();
  await visited.clock.runFor(1000);
  await leave(visited, sessionId, "Hide the tip");

  const page = await open(admin, sessionId);
  const replay = replayOf(page);
  await expect(replay.getByRole("heading", { name: "Growing ferns indoors" })).toBeVisible();
  const end = await endOf(page);
  expect(end).toBeGreaterThan(255_000);
  expect(end).toBeLessThan(290_000);

  // Play and pause.
  const early = await timeOf(page);
  await expect.poll(() => timeOf(page)).toBeGreaterThan(early + 500);
  await button(page, "Pause").click();
  const paused = await timeOf(page);
  await page.waitForTimeout(400);
  expect(await timeOf(page)).toBe(paused);
  await button(page, "Play").press("Space");
  await expect.poll(() => timeOf(page)).toBeGreaterThan(paused + 300);
  await button(page, "Pause").press("Enter");

  // Seek, back and forth.
  await seek(page, end);
  await expect(replay.getByText("Stand the pot on a tray")).toBeVisible();
  await seek(page, 5000);
  await expect.poll(() => timeOf(page)).toBe(5000);
  await expect(replay.getByText("Stand the pot on a tray")).toBeHidden();
  await position(page).evaluate((node: HTMLInputElement) => {
    const log = ((window as unknown as { seen: string[] }).seen = [] as string[]);
    const note = (name: string) => log.push(`${Math.round(performance.now())} ${name} value=${node.value} text=${node.getAttribute("aria-valuetext")} focus=${document.activeElement?.tagName}`);
    note("start");
    for (const type of ["keydown", "keyup", "input", "change", "focus", "blur"]) {
      node.addEventListener(type, (event) => { note(`${type} ${(event as KeyboardEvent).key ?? ""}`); setTimeout(() => note(`after ${type}`), 0); }, true);
    }
    setInterval(() => note("tick"), 100);
  });
  await position(page).press("ArrowRight");
  await page.waitForTimeout(800);
  console.log("DIAGNOSE", test.info().project.name, JSON.stringify(await page.evaluate(() => (window as unknown as { seen: string[] }).seen), null, 1));
  await expect.poll(() => timeOf(page)).toBe(10_000);
  await position(page).press("ArrowLeft");
  await position(page).press("ArrowLeft");
  await expect.poll(() => timeOf(page)).toBe(0);
  const box = (await position(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
  await expect.poll(async () => Math.abs(await timeOf(page) - end / 4)).toBeLessThan(end / 50);

  // Speed: how much of the visit passes in a second.
  const passed = async (ms: number) => {
    const from = { time: await timeOf(page), at: Date.now() };
    await page.waitForTimeout(ms);
    return (await timeOf(page) - from.time) / (Date.now() - from.at);
  };
  await seek(page, 2000);
  await page.getByLabel("Speed").selectOption("8");
  await button(page, "Play").click();
  const fast = await passed(1500);
  expect(fast).toBeGreaterThan(5);
  expect(fast).toBeLessThan(11);
  await page.getByLabel("Speed").focus();
  await page.keyboard.press("Home");
  await expect(page.getByLabel("Speed")).toHaveValue("1");
  expect(await passed(1500)).toBeLessThan(2);

  // Skipping is on at first. Four minutes then take a few seconds.
  await expect(page.getByLabel("Skip inactivity")).toBeChecked();
  await seek(page, 58_000);
  await expect(page.getByText("Skipping inactivity", { exact: true })).toBeVisible({ timeout: 6000 });
  await expect(button(page, "Play again")).toBeVisible({ timeout: 12_000 });
  await page.getByLabel("Skip inactivity").press("Space");
  await expect(page.getByLabel("Skip inactivity")).not.toBeChecked();
  await button(page, "Play again").click();
  await seek(page, 58_000);
  await page.waitForTimeout(4000);
  expect(await timeOf(page)).toBeLessThan(65_000);
  // What was chosen stays after a reload.
  await page.reload();
  await expect(page.getByLabel("Skip inactivity")).not.toBeChecked();
});

test("a visit with every signal plays to its end, and each marker is where it happened", async ({ visitor, admin }) => {
  const page = await visitor.newPage();
  await changePage(page, () => {
    document.querySelector("main")!.insertAdjacentHTML("afterbegin", '<button id="broken">Broken</button>');
    document.addEventListener("click", (event) => {
      const times = JSON.parse(sessionStorage.getItem("times") ?? "[]");
      sessionStorage.setItem("times", JSON.stringify([...times, { id: (event.target as Element).id, at: Date.now() }]));
    }, true);
  }, null);
  // When the player's time starts: at the first event of the recording.
  const sessionId = await recordedVisit(page);
  const start = JSON.parse(chunksOf(sessionId)[0].text)[0].timestamp as number;
  await page.waitForTimeout(700);
  await page.locator("#broken").click();
  await page.waitForTimeout(1200);
  await page.evaluate(() => (window as unknown as { retrace: { track(name: string, props: object): void } }).retrace.track("signup", { plan: "free" }));
  const event = Date.now();
  await page.waitForTimeout(600);
  await page.getByText("Ferns like shade").click({ clickCount: 5, delay: 30 });
  await page.waitForTimeout(600);
  await recordedVisit(page, "/index.html");
  await page.waitForTimeout(600);
  await recordedVisit(page);
  const back = query<{ started_at: number }>("SELECT started_at FROM pageviews WHERE session_id = ? ORDER BY started_at DESC LIMIT 1", sessionId)[0].started_at;
  const arrived = await page.evaluate(() => performance.timeOrigin);
  const clicks: { id: string; at: number }[] = await page.evaluate(() => JSON.parse(sessionStorage.getItem("times")!));
  await setHeading(page, sessionId, "Back again");
  await page.goto("about:blank");

  const player = await open(admin, sessionId);
  await expect(button(player, "Play again")).toBeVisible({ timeout: 25_000 });
  const marks = await marksIn(player);
  expect(marks.map((mark) => mark.title)).toEqual([
    "Page: /", "Dead click: #broken", 'Event: signup {"plan":"free"}', expect.stringMatching(/^Rage click: /), "Page: /index.html", "Page: /", "Quick back: /",
  ]);
  const near = (name: string, moment: number) => {
    const mark = marks.findLast(({ title }) => title.startsWith(name))!;
    expect(Math.abs(mark.at - (moment - start)), name).toBeLessThan(500);
  };
  near("Dead click", clicks[0].at);
  near("Event", event);
  // The fourth click of the burst is what makes it one.
  near("Rage click", clicks.filter(({ id }) => id !== "broken")[3].at);
  near("Quick back", back);
  // The tracker starts a little after the page does.
  expect(back - arrived).toBeLessThan(1500);

  // From the list beside the player, and from the timeline.
  await player.getByRole("button", { name: "Page /index.html" }).press("Enter");
  await expect(replayOf(player).getByRole("heading", { name: "Growing ferns indoors" })).toBeVisible();
  const second = marks.find((mark) => mark.title === "Page: /index.html")!.at;
  expect(Math.abs(await timeOf(player) - second)).toBeLessThan(1500);
  await expect(player.getByRole("button", { name: "Page /index.html" })).toHaveAttribute("aria-current", "step");
  await player.locator(".track .mark.dead").click();
  expect(Math.abs(await timeOf(player) - (clicks[0].at - start))).toBeLessThan(500);
});

test("a visit can be deleted, which leads to the next one in the list", async ({ visitor, admin }) => {
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) {
    const page = await visitor.newPage();
    // An address of their own, so that the filter leaves out the visits of other tests.
    await page.addInitScript(() => { if (location.pathname === "/") history.replaceState(null, "", "/to-delete"); });
    ids.push(await recordedVisit(page));
    await page.close();
  }
  const page = await open(admin, ids[1], "&path=/to-delete");
  const sessionIn = () => new URL(page.url()).searchParams.get("session");
  await page.getByRole("link", { name: "Previous visit" }).click();
  await expect.poll(sessionIn).toBe(ids[2]);
  await expect(page.getByRole("link", { name: "Next visit" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Previous visit" })).toBeHidden();
  await page.getByRole("link", { name: "Next visit" }).click();
  await expect.poll(sessionIn).toBe(ids[1]);
  await expect(page.getByRole("link", { name: "Next visit" })).toBeVisible();

  page.once("dialog", (dialog) => dialog.dismiss());
  await button(page, "Delete visit").click();
  expect(sessionIn()).toBe(ids[1]);
  await deleteWith(page, "Delete visit", () => expect.poll(sessionIn, { timeout: 2000 }).toBe(ids[0]));
  expect(query("SELECT id FROM sessions WHERE id = ?", ids[1])).toEqual([]);
  expect(storedFiles(`replays/sample/${ids[1]}/`)).toEqual([]);
  expect(chunksOf(ids[0]).length).toBeGreaterThan(0);
});

test("everything of one visitor can be deleted", async ({ visitor, admin }) => {
  const ids: string[] = [];
  for (let i = 0; i < 2; i++) {
    const page = await visitor.newPage();
    ids.push(await visit(page));
    if (i === 0) await page.getByRole("button", { name: "Accept" }).click();
    await recordedVisit(page);
    await expect.poll(() => query("SELECT visitor_id FROM sessions WHERE id = ? AND visitor_id IS NOT NULL", ids[i])).toHaveLength(1);
    await page.close();
  }
  const page = await open(admin, ids[0]);
  await deleteWith(page, "Delete visitor", () => expect(page).toHaveURL(/\/recordings/, { timeout: 2000 }));
  for (const id of ids) expect(query("SELECT id FROM sessions WHERE id = ?", id)).toEqual([]);
});

test("a 5-minute visit starts to play within 3 seconds on broadband", async ({ visitor, admin, browserName }) => {
  test.skip(browserName !== "chromium", "Only Chromium can slow the network down");
  const visited = await visitor.newPage();
  await visited.clock.install();
  await changePage(visited, () => {
    // Text that hardly compresses, for chunks of the size expected on a real site.
    const line = document.querySelector("main")!.appendChild(document.createElement("p"));
    setInterval(() => { line.textContent = Array.from({ length: 200 }, () => Math.random().toString(36).slice(2)).join(" "); }, 1000);
  }, null);
  const sessionId = await recordedVisit(visited);
  for (let second = 0; second < 300; second += 10) {
    await visited.mouse.move(second, 200);
    await visited.clock.runFor(10_000);
  }
  await visited.close();
  await expect.poll(() => storedFiles(`replays/sample/${sessionId}/`).length).toBeGreaterThan(28);
  const files = storedFiles(`replays/sample/${sessionId}/`);
  expect(files.reduce((sum, { body }) => sum + body.length, 0) / files.length).toBeGreaterThan(10_000);

  const page = await admin.newPage();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  const bytes = (megabits: number) => (megabits * 1_000_000) / 8;
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 40, downloadThroughput: bytes(10), uploadThroughput: bytes(5) });
  const began = Date.now();
  await page.goto(`/replay?session=${sessionId}`);
  await expect(button(page, "Pause")).toBeVisible();
  await expect(replayOf(page).getByRole("heading", { name: "Growing ferns indoors" })).toBeVisible();
  const took = Date.now() - began;
  console.log(`time to play: ${took} ms`);
  expect(took).toBeLessThan(3000);
});

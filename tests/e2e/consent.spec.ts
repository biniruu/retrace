import type { BrowserContext, Page } from "@playwright/test";
import { createRequire } from "node:module";
import type { Banner, ConsentMode } from "../../packages/shared/src/index.ts";
import { SAMPLE } from "../../scripts/local.ts";
import { query, storedFiles } from "../harness.ts";
import { changePage, chunksOf, expect, leaveOnce, sendNow, test, visit, withConfig } from "./visit.ts";

const AXE = createRequire(import.meta.url).resolve("axe-core/axe.min.js");

type Retrace = { consent: Record<"accept" | "decline" | "open", () => void>; track(name: string): void };
const consent = (page: Page, action: "accept" | "decline" | "open") =>
  page.evaluate((name) => (window as unknown as { retrace: Retrace }).retrace.consent[name](), action);

const banner = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string) => banner(page).getByRole("button", { name });

/** What the page has sent since this call, apart from asking for the config. */
function watch(page: Page) {
  const sent: { path: string; body: string }[] = [];
  let refused = 0;
  page.on("request", (req) => {
    const { port, pathname } = new URL(req.url());
    if (port === "3002" && req.method() === "POST") sent.push({ path: pathname.split("/")[2], body: req.postData() ?? "" });
  });
  page.on("response", (res) => { if (res.status() === 500 && new URL(res.url()).pathname === "/v1/events") refused++; });
  return {
    /** Batches answered with 500, because the local database was busy. The tracker sends each of them again. */
    refused: () => refused,
    paths: () => sent.map(({ path }) => path),
    batches: () => sent.filter(({ path }) => path === "events").map(({ body }) => JSON.parse(body)),
  };
}

const deviceStorage = (page: Page) => page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].sort());

/** Use the page for a while, as someone would who has not noticed the banner. */
async function useAndLeave(page: Page) {
  await page.mouse.move(50, 50);
  await page.getByText("Ferns like shade").click();
  await page.evaluate(() => (window as unknown as { retrace: Retrace }).retrace.track("used"));
  await page.waitForTimeout(400);
  // Playwright does not report what a page sends while it closes, so have it say so first.
  await page.evaluate(() => dispatchEvent(new Event("pagehide")));
  await page.waitForTimeout(200);
  await page.goto("about:blank");
  await page.waitForTimeout(200);
}

async function openPage(context: BrowserContext, consentMode: ConsentMode, path = "/") {
  const page = await context.newPage();
  await withConfig(page, { consentMode });
  const sent = watch(page);
  const configured = page.waitForResponse(/\/v1\/config\//);
  await page.goto(`${SAMPLE}${path}`);
  await configured;
  return { page, sent };
}

/** Wait until the page count is stored. A page that has gone cannot send it again. */
const countStored = (sent: ReturnType<typeof watch>) =>
  expect.poll(() => query("SELECT 1 FROM pageviews WHERE id = ?", sent.batches()[0]?.events[0].id ?? ""), { timeout: 10_000 }).toHaveLength(1);

/** One anonymous page count, and nothing on the device. */
async function expectOneCount(sent: ReturnType<typeof watch>, path: string) {
  expect(sent.paths()).toEqual(Array(1 + sent.refused()).fill("events"));
  const [batch, ...again] = sent.batches();
  for (const other of again) expect(other).toEqual(batch);
  expect(Object.keys(batch).sort()).toEqual(["events", "session", "site", "viewport"]);
  expect(batch.session).toBeNull();
  expect(batch.events).toEqual([expect.objectContaining({ type: "pageview", path, activeMs: 0, maxScrollPct: 0 })]);
  expect(query("SELECT session_id, active_ms FROM pageviews WHERE id = ?", batch.events[0].id)).toEqual([{ session_id: null, active_ms: 0 }]);
}

test.describe("what each mode sends", () => {
  test("record: everything but the visitor ID before a choice", async ({ visitor }) => {
    const { page, sent } = await openPage(visitor, "record");
    await expect(banner(page)).toBeVisible();
    await expect.poll(() => sent.batches().length).toBeGreaterThan(0);
    expect(await deviceStorage(page)).toEqual(["retrace-session"]);
    await expect(async () => {
      await sendNow(page);
      expect(sent.paths()).toContain("replay");
    }).toPass();
    await useAndLeave(page);
    for (const batch of sent.batches()) expect(batch.session).toMatchObject({ visitorId: null });
  });

  test("split: one anonymous page count before a choice", async ({ visitor }) => {
    const { page, sent } = await openPage(visitor, "split");
    await expect(banner(page)).toBeVisible();
    await countStored(sent);
    expect(await deviceStorage(page)).toEqual([]);
    await useAndLeave(page);
    await expectOneCount(sent, "/");
  });

  test("consent: nothing before a choice", async ({ visitor }) => {
    const { page, sent } = await openPage(visitor, "consent");
    await expect(banner(page)).toBeVisible();
    expect(await deviceStorage(page)).toEqual([]);
    await useAndLeave(page);
    expect(sent.paths()).toEqual([]);
  });

  for (const mode of ["record", "split", "consent"] as const) {
    test(`${mode}: everything after accepting`, async ({ visitor }) => {
      const { page, sent } = await openPage(visitor, mode);
      await button(page, "Accept").click();
      await expect(banner(page)).toHaveCount(0);
      await expect.poll(() => sent.batches().at(-1)?.session?.visitorId).toMatch(/^[0-9a-f]{32}$/);
      const { id, visitorId } = sent.batches().at(-1).session;
      await expect(async () => {
        await sendNow(page);
        expect(chunksOf(id).length).toBeGreaterThan(0);
      }).toPass();
      await useAndLeave(page);
      // This page view is counted once, even if it was first counted anonymously.
      await expect.poll(() => query("SELECT name FROM events WHERE session_id = ?", id)).toEqual([{ name: "used" }]);
      expect(query("SELECT visitor_id, pageview_count FROM sessions WHERE id = ?", id)).toEqual([{ visitor_id: visitorId, pageview_count: 1 }]);
      expect(new Set(sent.batches().map((batch) => batch.events[0].id)).size).toBe(1);
    });

    test(`${mode}: ${mode === "split" ? "only anonymous page counts" : "nothing"} on the pages after declining`, async ({ visitor }) => {
      const first = await openPage(visitor, mode);
      if (mode === "record") await expect.poll(() => first.sent.paths()).toContain("events");
      await button(first.page, "Decline").click();
      // Until the server has confirmed the deletion.
      await expect.poll(() => deviceStorage(first.page)).toEqual(["retrace-choice"]);
      await expect(banner(first.page)).toHaveCount(0);
      await first.page.goto("about:blank");
      const { page, sent } = await openPage(visitor, mode, "/?second");
      await page.waitForTimeout(300);
      await expect(banner(page)).toHaveCount(0);
      expect(await deviceStorage(page)).toEqual(["retrace-choice"]);
      if (mode === "split") await countStored(sent);
      await useAndLeave(page);
      if (mode === "split") await expectOneCount(sent, "/");
      else expect(sent.paths()).toEqual([]);
    });

    test(`${mode}: Global Privacy Control is a decline, even after accepting`, async ({ visitor }) => {
      const { page: before } = await openPage(visitor, mode);
      await button(before, "Accept").click();
      await before.close();
      await visitor.addInitScript(() => Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true }));
      const { page, sent } = await openPage(visitor, mode);
      await page.waitForTimeout(300);
      await consent(page, "accept");
      await consent(page, "open");
      await expect(banner(page)).toHaveCount(0);
      if (mode === "split") await countStored(sent);
      await useAndLeave(page);
      if (mode === "split") await expectOneCount(sent, "/");
      else expect(sent.paths()).toEqual([]);
    });
  }
});

test("the visitor ID appears on accepting, marks a returning visit, and changes after 12 months", async ({ visitor }) => {
  const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("retrace-visitor") ?? "null")?.id ?? null);
  const page = await visitor.newPage();
  await page.clock.install();
  const first = await visit(page);
  expect(await saved(page)).toBeNull();
  await button(page, "Accept").click();
  const id = await saved(page);
  expect(id).toMatch(/^[0-9a-f]{32}$/);
  const stored = (sessionId: string) => query("SELECT visitor_id, is_returning FROM sessions WHERE id = ?", sessionId);
  await expect.poll(() => stored(first)).toEqual([{ visitor_id: id, is_returning: 0 }]);
  await page.close();

  const again = await visitor.newPage();
  const second = await visit(again);
  expect(await saved(again)).toBe(id);
  await expect.poll(() => stored(second)).toEqual([{ visitor_id: id, is_returning: 1 }]);
  await again.close();

  const day = 86_400_000;
  for (const [days, isSame] of [[364, true], [367, false]] as const) {
    const later = await visitor.newPage();
    await later.clock.install({ time: Date.now() + days * day });
    await visit(later);
    expect(await saved(later) === id, `after ${days} days`).toBe(isSame);
    await later.close();
  }
});

test.describe("the banner", () => {
  const custom: Banner = {
    text: "Mogen we meten?", acceptLabel: "Ja", declineLabel: "Nee", policyLabel: "Privacybeleid",
    policyUrl: "https://fern.example/privacy", position: "bottom-right", color: "#ffd400",
  };

  test("shows the site's own text, position, color and policy link", async ({ visitor }) => {
    const page = await visitor.newPage();
    await withConfig(page, { banner: custom });
    await page.goto(SAMPLE);
    await expect(banner(page)).toContainText("Mogen we meten?");
    await expect(banner(page).getByRole("link", { name: "Privacybeleid" })).toHaveAttribute("href", custom.policyUrl!);
    const box = (await banner(page).boundingBox())!;
    expect(box.x + box.width).toBe(1280 - 16);
    // The two buttons look the same.
    const looks = await banner(page).getByRole("button").evaluateAll((buttons) => buttons.map((element) => {
      const { color, backgroundColor, fontSize, fontWeight, border, height } = getComputedStyle(element);
      return { color, backgroundColor, fontSize, fontWeight, border, height };
    }));
    expect(looks[0]).toEqual(looks[1]);
    expect(looks[0]).toMatchObject({ backgroundColor: "rgb(255, 212, 0)", color: "rgb(0, 0, 0)" });
  });

  test("can be accepted and declined with the keyboard alone", async ({ visitor }) => {
    for (const [label, choice] of [["Decline", "decline"], ["Accept", "accept"]] as const) {
      const page = await visitor.newPage();
      await visit(page);
      await consent(page, "open");
      // Asking for it moves the focus there.
      await expect(banner(page)).toBeFocused();
      for (let i = 0; i < 5 && !(await button(page, label).evaluate((element) => element.matches(":focus"))); i++) await page.keyboard.press("Tab");
      await expect(button(page, label)).toBeFocused();
      expect(await button(page, label).evaluate((element) => getComputedStyle(element).outlineStyle)).toBe("solid");
      await page.keyboard.press("Enter");
      await expect(banner(page)).toHaveCount(0);
      expect(await page.evaluate(() => localStorage.getItem("retrace-choice"))).toBe(choice);
      await page.evaluate(() => localStorage.clear());
      await page.close();
    }
  });

  test("can be reached with the Tab key when it appears by itself", async ({ visitor }) => {
    const page = await visitor.newPage();
    await visit(page);
    await expect(banner(page)).toBeVisible();
    await page.keyboard.press("Shift+Tab");
    await expect(button(page, "Accept")).toBeFocused();
  });

  for (const [name, settings] of [["default", undefined], ["custom", custom]] as const) {
    test(`has no accessibility violations: ${name}`, async ({ visitor }) => {
      for (const width of [1280, 320]) {
        const page = await visitor.newPage();
        await page.setViewportSize({ width, height: 700 });
        if (settings) await withConfig(page, { banner: settings });
        await page.goto(SAMPLE);
        await expect(banner(page)).toBeVisible();
        await page.addScriptTag({ path: AXE });
        const result = await page.evaluate(async () => {
          const { axe } = window as unknown as { axe: { run(context: object): Promise<Record<"violations" | "passes" | "incomplete", { id: string; help: string; nodes: { any: { message: string }[] }[] }[]>> } };
          const { violations, passes, incomplete } = await axe.run({ include: ["retrace-banner"] });
          return { violations: violations.map(({ id, help }) => `${id}: ${help}`), passes: passes.map(({ id }) => id), incomplete: incomplete.map(({ id, nodes }) => `${id}: ${nodes[0]?.any[0]?.message}`) };
        });
        expect(result.violations).toEqual([]);
        expect(result.passes).toEqual(expect.arrayContaining(["button-name", "aria-dialog-name"]));
        // axe cannot tell what is behind an element whose host has no size, so contrast is worked out here.
        expect(result.incomplete.filter((text) => !text.startsWith("color-contrast"))).toEqual([]);
        const contrasts = await banner(page).evaluate((box) => {
          const light = (color: string) => {
            const [r, g, b] = color.match(/\d+/g)!.map((part) => Number(part) / 255)
              .map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const contrast = (one: string, two: string) => {
            const [low, high] = [light(one), light(two)].sort((a, b) => a - b);
            return (high + 0.05) / (low + 0.05);
          };
          const behind = getComputedStyle(box).backgroundColor;
          return [...box.querySelectorAll("p, a, button")].map((element) => {
            const { color, backgroundColor } = getComputedStyle(element);
            return contrast(color, element.matches("button") ? backgroundColor : behind);
          });
        });
        expect(contrasts.length).toBeGreaterThanOrEqual(3);
        for (const contrast of contrasts) expect(contrast).toBeGreaterThanOrEqual(4.5);
        await page.close();
      }
    });
  }

  test("looks the same whatever the page's own styles say", async ({ visitor }) => {
    const shoot = async (css: string) => {
      const page = await visitor.newPage();
      await changePage(page, (text) => {
        const style = document.createElement("style");
        style.textContent = text;
        document.head.append(style);
      }, css);
      await page.goto(SAMPLE);
      await expect(banner(page)).toBeVisible();
      const box = await banner(page).boundingBox();
      // Only the banner, without the page around it.
      await page.evaluate(() => { document.body.style.setProperty("display", "none", "important"); });
      const image = await banner(page).screenshot();
      await page.close();
      return { box, image };
    };
    const plain = await shoot("");
    const hostile = await shoot(`
      html { font: italic 40px/3 serif; color: red; letter-spacing: 5px; }
      *, retrace-banner, html > * { display: none !important; opacity: 0 !important; position: static !important; z-index: -1 !important;
        color: red !important; font-size: 60px !important; transform: scale(3) !important; visibility: hidden !important; }
      html, main, head { display: block !important; opacity: 1 !important; transform: none !important; visibility: visible !important; }
      button { background: red !important; } p { margin: 100px !important; } div { width: 10px !important; }`);
    expect(hostile.box).toEqual(plain.box);
    expect(hostile.image.equals(plain.image)).toBe(true);
  });

  test("works under a strict Content Security Policy, and stays out of the recording", async ({ visitor }) => {
    const page = await visitor.newPage();
    const problems: string[] = [];
    page.on("console", (message) => { if (/Content Security Policy/.test(message.text())) problems.push(message.text()); });
    await changePage(page, () => {
      const meta = document.createElement("meta");
      meta.httpEquiv = "Content-Security-Policy";
      meta.content = "default-src 'none'; script-src http://localhost:3002; connect-src http://localhost:3002";
      document.head.append(meta);
    }, null);
    const sessionId = await visit(page);
    await expect(banner(page)).toBeVisible();
    expect(await banner(page).evaluate((element) => getComputedStyle(element).position)).toBe("fixed");
    await button(page, "Accept").click();
    await page.waitForTimeout(300);
    await leaveOnce(page, () => expect(chunksOf(sessionId).length).toBeGreaterThan(0));
    expect(JSON.stringify(chunksOf(sessionId))).not.toContain("May we record");
    expect(JSON.stringify(chunksOf(sessionId))).not.toContain("We record how");
    expect(query("SELECT * FROM clicks WHERE session_id = ?", sessionId)).toEqual([]);
    expect(problems).toEqual([]);
  });
});

test.describe("a change of mind", () => {
  const traces = (sessionId: string) => [
    ...["pageviews", "clicks", "events"].flatMap((table) => query(`SELECT * FROM ${table} WHERE session_id = ?`, sessionId)),
    ...query("SELECT * FROM sessions WHERE id = ?", sessionId), ...storedFiles(`replays/sample/${sessionId}/`),
  ];
  /**
   * Wait until the server has confirmed the deletion, which is when the device
   * forgets the session too. While the local database is busy, that takes a few tries.
   */
  const confirmed = (page: Page) => expect.poll(() => deviceStorage(page), { timeout: 20_000 }).toEqual(["retrace-choice"]);

  test("declining after accepting deletes the session, and nothing more is sent", async ({ visitor }) => {
    const page = await visitor.newPage();
    const sent = watch(page);
    const sessionId = await visit(page);
    await button(page, "Accept").click();
    await page.getByText("Ferns like shade").click();
    await expect(async () => {
      await sendNow(page);
      expect(traces(sessionId).length).toBeGreaterThan(3);
    }).toPass();

    await consent(page, "open");
    await button(page, "Decline").click();
    await confirmed(page);
    expect(traces(sessionId)).toEqual([]);
    const paths = sent.paths();
    expect(paths.at(-1)).toBe("forget");
    await useAndLeave(page);
    expect(sent.paths()).toEqual(paths);
    expect(traces(sessionId)).toEqual([]);

    // And accepting again starts afresh.
    await page.goto(SAMPLE);
    await expect.poll(() => page.evaluate(() => "retrace" in window)).toBe(true);
    await page.waitForTimeout(300);
    await consent(page, "accept");
    await expect.poll(() => sent.batches().at(-1).session?.id).not.toBe(sessionId);
  });

  test("a batch that is on its way while declining is deleted too", async ({ visitor }) => {
    const page = await visitor.newPage();
    const sessionId = await visit(page);
    await page.route("**/v1/events", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await page.getByText("Ferns like shade").click();
    const arrived = page.waitForResponse("**/v1/events");
    await page.evaluate(() => dispatchEvent(new Event("pagehide")));
    await consent(page, "decline");
    // It brings the session back, so the deletion has to be asked for again after it.
    await arrived;
    await confirmed(page);
    expect(traces(sessionId)).toEqual([]);
  });

  test("a batch that waits for its next try does not hold up the deletion", async ({ visitor }) => {
    const page = await visitor.newPage();
    await page.clock.install();
    const sessionId = await visit(page);
    let older: string | undefined;
    let tries = 0;
    await page.route("**/v1/events", async (route) => {
      const body = route.request().postData()!;
      older ??= body;
      if (body === older) {
        tries++;
        return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" } });
      }
      await new Promise((resolve) => setTimeout(resolve, 700));
      await route.continue();
    });
    await page.getByText("Ferns like shade").click();
    await sendNow(page);
    // After its third try, it waits for 15 seconds.
    await expect(async () => {
      await page.clock.runFor(1000);
      expect(tries).toBe(3);
    }).toPass();
    await page.getByText("Ferns like shade").click();
    const arrived = page.waitForResponse((res) => res.url().endsWith("/v1/events") && res.status() === 204);
    await sendNow(page);
    await consent(page, "decline");
    await arrived;
    await expect.poll(() => deviceStorage(page), { timeout: 8000 }).toEqual(["retrace-choice"]);
    expect(traces(sessionId)).toEqual([]);
    expect(tries).toBe(3);
  });

  test("a session that could not be deleted is deleted on the next page", async ({ visitor }) => {
    const page = await visitor.newPage();
    const sessionId = await visit(page);
    await page.route("**/v1/forget", (route) => route.abort());
    await consent(page, "decline");
    await page.waitForTimeout(200);
    await page.goto("about:blank");
    expect(traces(sessionId).length).toBeGreaterThan(0);
    await page.unroute("**/v1/forget");
    await page.goto(SAMPLE);
    await expect.poll(() => traces(sessionId)).toEqual([]);
    await expect.poll(() => deviceStorage(page)).toEqual(["retrace-choice"]);
  });

  test("a choice in one tab applies to the others", async ({ visitor }) => {
    const [one, two] = [await visitor.newPage(), await visitor.newPage()];
    const sessions = [await visit(one), await visit(two)];
    await button(one, "Decline").click();
    await expect(banner(two)).toHaveCount(0);
    for (const id of sessions) await expect.poll(() => traces(id)).toEqual([]);
  });
});

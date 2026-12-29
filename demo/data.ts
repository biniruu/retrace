// All data of the public demo: the recorded visits, and a longer history made
// from them. It uses no clock and no real randomness, so it is always the same.
import {
  addDays, DAY_MS, dayIn, defaultBanner, type FunnelStep, quickBacks, replayKey, SETTINGS_COLUMNS, settingsValues,
} from "../packages/shared/src/index.ts";
import { DEMO_NOW } from "../config/resources.ts";
import { DEMO_ORIGIN, DEMO_SITE as SITE, readRecordings, type Recording, type Row } from "./recordings.ts";

const TIMEZONE = "Europe/London";
const DAYS = 90;
const HOUR_MS = 3_600_000;
/** Longer than any visit, so that each one is over by "now". */
const SPARE_MS = HOUR_MS;

/** Events for clicks on an element, as the tracker would send them for a click event. */
const CLICK_EVENT = { name: "Add to basket", selector: "#add-to-basket" };
const FUNNELS: { name: string; steps: FunnelStep[] }[] = [
  { name: "Starter kit", steps: [{ type: "page", path: "/kits" }, { type: "page", path: "/kits/starter" }, { type: "event", source: "click", name: CLICK_EVENT.name }] },
  { name: "Newsletter", steps: [{ type: "page", path: "*" }, { type: "page", path: "/signup" }, { type: "event", source: "code", name: "signup" }] },
];

/** Numbers from 0 to 1 that look random and are the same every time (mulberry32). */
function numbers(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let mixed = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

type Weighted<T> = [weight: number, value: T][];

/** How often each recorded visit is the pattern for one in the history. */
const PATTERNS: Weighted<string> = [
  [5, "desktop-buys-and-signs-up"], [6, "desktop-signs-up"], [4, "desktop-broken-button"], [5, "desktop-wrong-guide"],
  [9, "desktop-leaves-the-form"], [5, "desktop-asks-a-question"], [8, "desktop-one-look"], [4, "tablet-reads-then-buys"],
  [5, "tablet-looks-around"], [12, "mobile-reads-a-guide"], [14, "mobile-one-look"], [7, "mobile-buys-and-signs-up"],
  [5, "mobile-broken-button"], [6, "mobile-wrong-guide"],
];
type Source = { referrer_host: string | null; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null };
const from = (referrer_host: string | null, utm_source: string | null = null, utm_medium: string | null = null, utm_campaign: string | null = null): Source =>
  ({ referrer_host, utm_source, utm_medium, utm_campaign });
const SOURCES: Weighted<Source> = [
  [38, from("www.google.com")], [24, from(null)], [6, from("duckduckgo.com")], [5, from("www.bing.com")], [8, from("www.pinterest.com")],
  [9, from("www.instagram.com", "instagram", "social", "starter-kit")], [10, from(null, "garden-weekly", "email", "spring")],
];
const COUNTRIES: Weighted<string> = [[34, "GB"], [18, "US"], [12, "DE"], [10, "NL"], [8, "FR"], [6, "IE"], [5, "KR"], [4, "ES"], [3, "SE"]];
const SOFTWARE: Record<string, Weighted<[browser: string, os: string]>> = {
  desktop: [[46, ["Chrome", "Windows"]], [16, ["Chrome", "macOS"]], [14, ["Safari", "macOS"]], [12, ["Edge", "Windows"]], [9, ["Firefox", "Windows"]], [3, ["Firefox", "Linux"]]],
  tablet: [[70, ["Safari", "iOS"]], [30, ["Chrome", "Android"]]],
  mobile: [[52, ["Safari", "iOS"]], [40, ["Chrome", "Android"]], [8, ["Firefox", "Android"]]],
};

export type DemoData = { tables: Record<string, Row[]>; files: { key: string; body: string }[] };

export function demoData(): DemoData {
  const random = numbers(20261228);
  const between = (low: number, high: number) => low + random() * (high - low);
  const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
  const pick = <T>(choices: Weighted<T>): T => {
    let left = random() * choices.reduce((sum, [weight]) => sum + weight, 0);
    return choices.find(([weight]) => (left -= weight) < 0)?.[1] ?? choices[0][1];
  };
  const newId = () => Array.from({ length: 8 }, () => Math.floor(random() * 65536).toString(16).padStart(4, "0")).join("");

  const recordings = new Map(readRecordings().map((recording) => [recording.name, recording]));
  const tables: Record<string, Row[]> = { sessions: [], pageviews: [], clicks: [], move_grids: [], events: [] };
  const files: DemoData["files"] = [];
  const day = (ms: number) => dayIn(TIMEZONE, ms);

  /** Add a visit, with every figure worked out again from what is in it. */
  function add(visit: Omit<Recording, "replays">, about: Row) {
    const { session, pageviews, clicks, move_grids, events } = visit;
    const views = pageviews.map((view) => ({ path: String(view.path), activeMs: Number(view.active_ms) }));
    const shared = { ...about, site_id: SITE };
    const { visitor_id, is_returning, browser, os, ...onViews } = shared as Row;
    const last = pageviews.at(-1)!;
    tables.sessions.push({
      ...session, ...onViews, visitor_id, is_returning, browser, os, local_day: day(Number(session.started_at)),
      last_seen_at: Number(last.started_at) + Number(last.active_ms), exit_path: last.path, pageview_count: pageviews.length,
      active_ms: views.reduce((sum, { activeMs }) => sum + activeMs, 0),
      rage_count: clicks.filter((click) => click.is_rage).length, dead_count: clicks.filter((click) => click.is_dead).length,
      quick_back_count: quickBacks(views).length,
    });
    // Only the page that the visitor came to has a source.
    const { referrer_host, utm_source, utm_medium, utm_campaign, ...place } = onViews;
    pageviews.forEach((view, i) => tables.pageviews.push({
      ...view, ...place, ...(i === 0 ? { referrer_host, utm_source, utm_medium, utm_campaign } : from(null)), local_day: day(Number(view.started_at)),
    }));
    for (const click of clicks) {
      tables.clicks.push({ ...click, site_id: SITE });
      if (click.selector !== CLICK_EVENT.selector) continue;
      events.push({
        id: newId(), session_id: session.id, pageview_id: click.pageview_id, ts: click.ts, name: CLICK_EVENT.name, source: "click", props: null,
      });
    }
    for (const grid of move_grids) {
      const view = pageviews.find(({ id }) => id === grid.pageview_id)!;
      tables.move_grids.push({ ...grid, site_id: SITE, local_day: day(Number(view.started_at)) });
    }
    for (const event of events) tables.events.push({ ...event, site_id: SITE, local_day: day(Number(event.ts)) });
  }

  // Someone who comes back keeps the device, browser and country.
  type Visitor = { id: string; country: string; software: [string, string] };
  const visitors: Record<string, Visitor[]> = { desktop: [], tablet: [], mobile: [] };
  function someone(device: string) {
    const known = visitors[device];
    if (known.length > 20 && random() < 0.22) return { visitor: known[Math.floor(random() * known.length)], isReturning: 1 };
    const visitor = { id: newId(), country: pick(COUNTRIES), software: pick(SOFTWARE[device]) };
    known.push(visitor);
    return { visitor, isReturning: 0 };
  }

  /** A visit like a recorded one: slower or faster, sometimes over sooner, and never quite in the same places. */
  function repeat(pattern: Recording, startedAt: number) {
    const { device } = pattern.session;
    const { visitor, isReturning } = someone(String(device));
    const sessionId = newId();
    const speed = between(1, 4.5);
    const offset = (ms: Row[string]) => Math.round(startedAt + (Number(ms) - Number(pattern.session.started_at)) * speed);
    const count = random() < 0.3 ? Math.ceil(random() * pattern.pageviews.length) : pattern.pageviews.length;
    const ids = new Map(pattern.pageviews.slice(0, count).map(({ id }) => [id, newId()]));
    const pageviews = pattern.pageviews.slice(0, count).map((view) => ({
      ...view, id: ids.get(view.id)!, session_id: sessionId, started_at: offset(view.started_at),
      active_ms: Math.round(Number(view.active_ms) * speed * between(0.6, 1)), has_snapshot: 0,
      max_scroll_pct: Number(view.max_scroll_pct) === 100 ? 100 : Math.round(clamp(Number(view.max_scroll_pct) + between(-15, 15), 20, 100)),
    }));
    // A burst of clicks stays whole, because its last click stands for all of it.
    const isBurst = pattern.clicks.some((click) => click.is_rage);
    const clicks = pattern.clicks.filter((click) => ids.has(click.pageview_id) && (isBurst || click.selector === CLICK_EVENT.selector || random() < 0.8)).map((click) => {
      const [x, y] = [between(-14, 14), between(-14, 14)];
      return {
        ...click, id: newId(), session_id: sessionId, pageview_id: ids.get(click.pageview_id)!, ts: offset(click.ts),
        rel_x: Math.round(clamp(Number(click.rel_x) + x, 2, 98) * 100) / 100, rel_y: Math.round(clamp(Number(click.rel_y) + y, 2, 98) * 100) / 100,
      };
    });
    const move_grids = pattern.move_grids.filter((grid) => ids.has(grid.pageview_id) && random() < 0.5).map((grid) => {
      const cells: Record<number, number> = {};
      const shift = Math.round(between(-1, 1)) + 50 * Math.round(between(-1, 1));
      for (const [cell, samples] of Object.entries(JSON.parse(String(grid.cells)) as Record<string, number>)) {
        if (random() < 0.75) cells[Math.max(0, Number(cell) + shift)] = samples;
      }
      return { ...grid, pageview_id: ids.get(grid.pageview_id)!, cells: JSON.stringify(cells), samples: Object.values(cells).reduce((sum, one) => sum + one, 0) };
    });
    const events = pattern.events.filter((event) => ids.has(event.pageview_id)).map((event) => ({
      ...event, id: newId(), session_id: sessionId, pageview_id: ids.get(event.pageview_id)!, ts: offset(event.ts),
    }));
    add({
      session: { ...pattern.session, id: sessionId, started_at: startedAt, replay_bytes: 0, replay_chunks: 0 }, pageviews, clicks, move_grids, events,
    }, { ...pick(SOURCES), country: visitor.country, visitor_id: visitor.id, is_returning: isReturning, browser: visitor.software[0], os: visitor.software[1] });
  }

  /** A page view of someone who declined: SPEC.md section 5. */
  function count(startedAt: number) {
    const pattern = recordings.get(pick(PATTERNS))!;
    const view = pattern.pageviews[Math.floor(random() * pattern.pageviews.length)];
    tables.pageviews.push({
      ...view, id: newId(), site_id: SITE, session_id: null, started_at: startedAt, local_day: day(startedAt), has_snapshot: 0,
      active_ms: Math.round(between(2000, 60_000)), ...(view.is_entry ? pick(SOURCES) : from(null)), country: pick(COUNTRIES),
    });
  }

  const today = day(DEMO_NOW);
  const start = (date: string) => Date.parse(`${date}T00:00:00Z`);
  for (let i = DAYS - 1; i >= 1; i--) {
    const date = addDays(today, -i);
    const isWeekend = [0, 6].includes(new Date(start(date)).getUTCDay());
    // More visits over time, and at weekends.
    const visits = Math.round((8 + 7 * (1 - i / DAYS)) * (isWeekend ? 1.35 : 1) * between(0.75, 1.25));
    // Most people come between 8 in the morning and 11 at night.
    const times = Array.from({ length: visits }, () => start(date) + (8 + 15 * ((random() + random()) / 2)) * HOUR_MS).sort((a, b) => a - b);
    for (const time of times) {
      repeat(recordings.get(pick(PATTERNS))!, Math.round(time));
      if (random() < 0.3) count(Math.round(time + between(0, HOUR_MS)));
    }
  }

  // The recorded visits are the newest ones, over the last two days.
  const all = [...recordings.values()];
  let replayBytes = 0;
  all.forEach((recording, i) => {
    const { session, replays } = recording;
    const startedAt = Math.round(DEMO_NOW - SPARE_MS - i * 2.3 * HOUR_MS - between(0, HOUR_MS));
    const shift = startedAt - Number(session.started_at);
    const later = (rows: Row[], column: string) => rows.map((row) => ({ ...row, [column]: Number(row[column]) + shift }));
    const { visitor, isReturning } = someone(String(session.device));
    let bytes = 0;
    for (const [pageviewId, events] of Object.entries(replays)) {
      const body = JSON.stringify(events.map((event) => ({ ...event, timestamp: event.timestamp + shift })));
      files.push({ key: replayKey(SITE, String(session.id), pageviewId, 0, "json"), body });
      bytes += body.length;
    }
    replayBytes += bytes;
    const { referrer_host, utm_source, utm_medium, utm_campaign } = session;
    add({
      session: { ...session, started_at: startedAt, replay_bytes: bytes, replay_chunks: Object.keys(replays).length },
      pageviews: later(recording.pageviews, "started_at"), clicks: later(recording.clicks, "ts"), move_grids: recording.move_grids, events: later(recording.events, "ts"),
    }, {
      referrer_host, utm_source, utm_medium, utm_campaign, country: visitor.country, visitor_id: visitor.id, is_returning: isReturning,
      browser: visitor.software[0], os: visitor.software[1],
    });
  });

  const createdAt = DEMO_NOW - DAYS * DAY_MS;
  const settings = settingsValues({
    name: "Fern & Field", origins: [DEMO_ORIGIN], timezone: TIMEZONE, consentMode: "split", banner: defaultBanner("split"),
    maskSelectors: [], blockSelectors: [], allowedParams: [],
  });
  return {
    tables: {
      sites: [{ id: SITE, public_key: SITE, ...Object.fromEntries(SETTINGS_COLUMNS.split(", ").map((name, i) => [name, settings[i]])) }],
      ...tables,
      click_events: [{ id: newId(), site_id: SITE, ...CLICK_EVENT, created_at: createdAt }],
      funnels: FUNNELS.map(({ name, steps }) => ({ id: newId(), site_id: SITE, name, steps: JSON.stringify(steps), created_at: createdAt })),
      usage_daily: [{ day: new Date(DEMO_NOW).toISOString().slice(0, 10), replay_bytes: replayBytes, replay_chunks: files.length }],
    },
    files,
  };
}

import type { FunnelStep } from "../../packages/shared/src/index.ts";
import { newId } from "../harness.ts";

// A small dataset, counted by hand. The figures in `EXPECTED` were worked out on
// paper from the lists below, and never by running the code they check.
//
// The site is in Tokyo, 9 hours ahead of UTC. `day` is how many days before the
// last day of the period a visit was, by the calendar there, and `hour` is the
// time there. The period is days 6 to 0, and the one before it days 13 to 7.

export const COUNTED = "counted";
export const COUNTED_WEST = `${COUNTED}-west`;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** The last day of the period: three days ago, so that nothing in it is in the future. */
const lastDay = new Date(Date.now() - 3 * DAY_MS).toISOString().slice(0, 10);
export const day = (before: number) => new Date(Date.parse(lastDay) - before * DAY_MS).toISOString().slice(0, 10);

type Visit = {
  name: string; day: number; hour: number;
  visitor: string | null; returning?: true;
  referrer?: string; campaign?: string;
  country: string; device: string; browser: string;
  /** Path, seconds after the start, and seconds of active time. */
  pages: [path: string, at: number, active: number][];
  /** Name, seconds after the start, and where it came from. */
  events?: [name: string, at: number, source: "code" | "click"][];
};

const VISITS: Visit[] = [
  // The period.
  { name: "s1", day: 0, hour: 11, visitor: "V1", referrer: "search.example", country: "NL", device: "desktop", browser: "Chrome",
    pages: [["/", 0, 4], ["/pricing", 10, 20], ["/signup", 40, 30]], events: [["signup", 70, "code"]] },
  { name: "s2", day: 0, hour: 12, visitor: "V1", returning: true, country: "NL", device: "desktop", browser: "Chrome",
    pages: [["/pricing", 0, 5]] },
  { name: "s3", day: 1, hour: 9, visitor: "V2", referrer: "news.example", campaign: "spring", country: "DE", device: "mobile", browser: "Safari",
    pages: [["/", 0, 8], ["/blog/ferns", 9, 12]], events: [["menu", 2, "click"]] },
  // Just under 10 seconds: a bounce.
  { name: "s4", day: 1, hour: 23, visitor: null, referrer: "search.example", country: "US", device: "tablet", browser: "Firefox",
    pages: [["/blog/ferns", 0, 9.999]] },
  // Exactly 10 seconds: not a bounce.
  { name: "s5", day: 2, hour: 15, visitor: "V3", returning: true, country: "NL", device: "mobile", browser: "Safari",
    pages: [["/blog/moss", 0, 10]], events: [["signup", 3, "code"]] },
  // An hour into the period in Tokyo, when it was still the day before in UTC.
  { name: "s6", day: 6, hour: 1, visitor: "V2", returning: true, campaign: "spring", country: "DE", device: "mobile", browser: "Safari",
    pages: [["/", 0, 1], ["/pricing", 5, 2], ["/", 8, 3], ["/signup", 20, 6]], events: [["menu", 6, "click"], ["menu", 9, "click"]] },
  // The period before.
  { name: "p1", day: 7, hour: 23, visitor: "V1", country: "NL", device: "desktop", browser: "Chrome",
    pages: [["/", 0, 30], ["/pricing", 60, 10]], events: [["signup", 65, "code"]] },
  { name: "p2", day: 13, hour: 0, visitor: null, country: "US", device: "mobile", browser: "Safari", pages: [["/", 0, 3]] },
  // Just outside both.
  { name: "o1", day: 14, hour: 23, visitor: "V4", country: "FR", device: "desktop", browser: "Edge", pages: [["/", 0, 60]] },
  { name: "o2", day: -1, hour: 0, visitor: "V5", country: "FR", device: "desktop", browser: "Edge", pages: [["/", 0, 60]] },
];

/** Page views of visitors who agreed to nothing: only counted, without a session. */
const COUNTS = [
  { day: 0, hour: 8, path: "/", isEntry: 1, referrer: "search.example", country: "NL", device: "desktop" },
  { day: 0, hour: 8, path: "/pricing", isEntry: 0, referrer: null, country: "NL", device: "desktop" },
  { day: 3, hour: 20, path: "/blog/ferns", isEntry: 1, referrer: null, country: "US", device: "mobile" },
  { day: 10, hour: 20, path: "/", isEntry: 1, referrer: null, country: "US", device: "mobile" },
];

export const EXPECTED = {
  // Page views: 3 + 1 + 2 + 1 + 1 + 4 in sessions, and 3 counts.
  // Visits: 6 sessions, and the 2 counts that are entries.
  // Known: V1, V2 and V3. Of the 5 sessions with a visitor, s2, s5 and s6 return.
  // Active seconds in order: 5, 9.999, 10, 12, 20, 54. The middle is between 10 and 12.
  // Bounces: s2 and s4.
  current: { views: 15, visits: 8, anonymous: 2, sessions: 6, visitors: 3, identified: 5, returning: 3, bounces: 2, medianActiveMs: 11_000 },
  // Page views: 2 + 1, and 1 count. Active seconds: 3 and 40. Bounce: p2.
  previous: { views: 4, visits: 3, anonymous: 1, sessions: 2, visitors: 1, identified: 1, returning: 0, bounces: 1, medianActiveMs: 21_500 },
  days: [
    { day: day(6), visits: 1, views: 4 },
    { day: day(5), visits: 0, views: 0 },
    { day: day(4), visits: 0, views: 0 },
    { day: day(3), visits: 1, views: 1 },
    { day: day(2), visits: 1, views: 1 },
    { day: day(1), visits: 2, views: 3 },
    { day: day(0), visits: 3, views: 6 },
  ],
  tables: {
    // s1, s3, s6 twice and a count; s1, s2, s6 and a count; s3, s4 and a count; s1 and s6; s5.
    pages: [["/", 5], ["/pricing", 4], ["/blog/ferns", 3], ["/signup", 2], ["/blog/moss", 1]],
    // s1, s3, s6 and a count; s4 and a count; s5; s2.
    entries: [["/", 4], ["/blog/ferns", 2], ["/blog/moss", 1], ["/pricing", 1]],
    // Null is a visit without one: s2, s5, s6 and a count.
    referrers: [[null, 4], ["search.example", 3], ["news.example", 1]],
    campaigns: [["spring", 2]],
    countries: [["NL", 4], ["DE", 2], ["US", 2]],
    devices: [["mobile", 4], ["desktop", 3], ["tablet", 1]],
    // Not known for the two counts.
    browsers: [["Safari", 3], [null, 2], ["Chrome", 2], ["Firefox", 1]],
  } as Record<string, [string | null, number][]>,
  // Name, source, how often, and in how many sessions. The one of p1 is outside the period.
  events: [
    { name: "menu", source: "click", events: 3, sessions: 2 },
    { name: "signup", source: "code", events: 2, sessions: 2 },
  ],
};

/**
 * Funnels, with how many of the sessions of the period got to each step, the
 * median time in ms from the step before, and which sessions stopped after it.
 */
export const FUNNELS: { name: string; steps: FunnelStep[]; all: Reached[]; device: Record<string, Reached[]>; referrer: Record<string, Reached[]>; stopped: string[][] }[] = [
  {
    // The first: s1, s3 and s6. The second: s1 after 10 s, and s6 after 5 s. The third: s1 after 60 s more.
    name: "Front page to sign-up",
    steps: [{ type: "page", path: "/" }, { type: "page", path: "/pricing" }, { type: "event", source: "code", name: "signup" }],
    all: [[3, 0], [2, 7500], [1, 60_000]],
    device: { mobile: [[2, 0], [1, 5000], [0, null]], desktop: [[1, 0], [1, 10_000], [1, 60_000]] },
    referrer: { "search.example": [[1, 0], [1, 10_000], [1, 60_000]], "news.example": [[1, 0], [0, null], [0, null]], none: [[1, 0], [1, 5000], [0, null]] },
    stopped: [["s3"], ["s6"]],
  },
  {
    // The first: s1, s3 and s6. The menu: s3 after 2 s, and s6 after 6 s. The third: s6 after 14 s more.
    name: "Menu to sign-up page",
    steps: [{ type: "page", path: "/" }, { type: "event", source: "click", name: "menu" }, { type: "page", path: "/sign*" }],
    all: [[3, 0], [2, 4000], [1, 14_000]],
    device: { mobile: [[2, 0], [2, 4000], [1, 14_000]], desktop: [[1, 0], [0, null], [0, null]] },
    referrer: { "search.example": [[1, 0], [0, null], [0, null]], "news.example": [[1, 0], [1, 2000], [0, null]], none: [[1, 0], [1, 6000], [1, 14_000]] },
    stopped: [["s1"], ["s3"]],
  },
];
/** Sessions, and the median time from the step before. */
type Reached = [sessions: number, medianMs: number | null];

type Execute = (sql: string, ...values: (string | number | null)[]) => unknown;

/** Add both sites with their visits. Returns the ID of each session by its name. */
export function addCounted(execute: Execute, counted = COUNTED): Record<string, string> {
  const west = `${counted}-west`;
  const add = (table: string, row: Record<string, string | number | null>) =>
    execute(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, ...Object.values(row));
  for (const [id, timezone] of [[counted, "Asia/Tokyo"], [west, "America/Los_Angeles"]]) {
    add("sites", { id, name: `Test data (${timezone})`, public_key: id, origins: '["http://localhost:3099"]', timezone });
  }
  const moment = (before: number, hour: number) => Date.parse(day(before)) + (hour - 9) * HOUR_MS;

  const visitors = new Map<string, string>();
  const sessions: Record<string, string> = {};
  function addVisit(visit: Visit, site: string, localDay: string) {
    const start = moment(visit.day, visit.hour);
    const id = newId();
    if (visit.visitor && !visitors.has(visit.visitor)) visitors.set(visit.visitor, newId());
    const source = { referrer_host: visit.referrer ?? null, utm_campaign: visit.campaign ?? null, country: visit.country, device: visit.device };
    const active = visit.pages.map(([, , seconds]) => Math.round(seconds * 1000));
    add("sessions", {
      id, site_id: site, visitor_id: visit.visitor && visitors.get(visit.visitor)!, is_returning: visit.returning ? 1 : 0, started_at: start,
      last_seen_at: start + visit.pages.at(-1)![1] * 1000 + active.at(-1)!, local_day: localDay, entry_path: visit.pages[0][0], exit_path: visit.pages.at(-1)![0],
      ...source, browser: visit.browser, os: "Any", pageview_count: visit.pages.length, active_ms: active.reduce((sum, ms) => sum + ms, 0),
    });
    const pageviews = visit.pages.map(([path, at], i) => {
      const pageview = newId();
      add("pageviews", {
        id: pageview, site_id: site, session_id: id, path, started_at: start + at * 1000, local_day: localDay, is_entry: i === 0 ? 1 : 0,
        ...(i === 0 ? source : { country: visit.country, device: visit.device }), active_ms: active[i],
      });
      return pageview;
    });
    for (const [name, at, from] of visit.events ?? []) {
      add("events", { id: newId(), site_id: site, session_id: id, pageview_id: pageviews[0], ts: start + at * 1000, local_day: localDay, name, source: from });
    }
    return id;
  }
  for (const visit of VISITS) sessions[visit.name] = addVisit(visit, counted, day(visit.day));
  for (const count of COUNTS) {
    add("pageviews", {
      id: newId(), site_id: counted, session_id: null, path: count.path, started_at: moment(count.day, count.hour), local_day: day(count.day),
      is_entry: count.isEntry, referrer_host: count.referrer, country: count.country, device: count.device,
    });
  }
  // The same moment as s1, at which it was still the day before in Los Angeles.
  sessions.west = addVisit({ ...VISITS[0], name: "west", visitor: "V6" }, west, day(1));
  return sessions;
}

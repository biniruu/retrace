import { addDays, countDays, momentsAround } from "@retrace/shared";
import type { Range } from "./refusal";
import { type Stats, type Table, TABLES, type Totals } from "./stats-types";
import { db } from "./storage";

const BOUNCE_MS = 10_000;
const TABLE_ROWS = 10;

const OF_SESSIONS = "site_id = ? AND started_at > ? AND started_at < ? AND local_day BETWEEN ? AND ?";
const OF_PAGEVIEWS = "site_id = ? AND local_day BETWEEN ? AND ?";
const ANONYMOUS_ENTRY = "session_id IS NULL AND is_entry";

type PageviewDay = { day: string; views: number; anonymous: number };
type SessionDay = { day: string; sessions: number; identified: number; returning: number; bounces: number };

const sum = <Row,>(rows: Row[], pick: (row: Row) => number) => rows.reduce((total, row) => total + pick(row), 0);

/** Every figure of the overview. */
export async function getStats({ siteId, from, to }: Range): Promise<Stats> {
  const length = countDays(from, to);
  const before = { from: addDays(from, -length), to: addDays(from, -1) };
  const sessionsOf = (range: { from: string; to: string }) => {
    const { start, end } = momentsAround(range.from, range.to);
    return [siteId, start, end, range.from, range.to];
  };
  // Neither of these two can be added up from days.
  const perSession = (range: { from: string; to: string }) => db().prepare(
    `SELECT COUNT(DISTINCT visitor_id) AS visitors,
       AVG(active_ms) FILTER (WHERE place IN ((total + 1) / 2, (total + 2) / 2)) AS medianActiveMs
     FROM (SELECT visitor_id, active_ms, ROW_NUMBER() OVER (ORDER BY active_ms) AS place, COUNT(*) OVER () AS total
           FROM sessions WHERE ${OF_SESSIONS})`,
  ).bind(...sessionsOf(range));

  const [pageviewDays, sessionDays, current, previous, pages, others] = await db().batch([
    db().prepare(
      `SELECT local_day AS day, COUNT(*) AS views, SUM(${ANONYMOUS_ENTRY}) AS anonymous
       FROM pageviews WHERE ${OF_PAGEVIEWS} GROUP BY local_day`,
    ).bind(siteId, before.from, to),
    db().prepare(
      `SELECT local_day AS day, COUNT(*) AS sessions, COUNT(visitor_id) AS identified,
         SUM(visitor_id IS NOT NULL AND is_returning) AS "returning",
         SUM(pageview_count <= 1 AND active_ms < ${BOUNCE_MS}) AS bounces
       FROM sessions WHERE ${OF_SESSIONS} GROUP BY local_day`,
    ).bind(...sessionsOf({ from: before.from, to })),
    perSession({ from, to }),
    perSession(before),
    db().prepare(
      `SELECT path AS name, COUNT(*) AS count FROM pageviews WHERE ${OF_PAGEVIEWS}
       GROUP BY path ORDER BY count DESC, name LIMIT ${TABLE_ROWS}`,
    ).bind(siteId, from, to),
    // Each visit is read once, and counted in every table.
    db().prepare(
      `WITH visits AS (
         SELECT entry_path AS entry, referrer_host, utm_campaign, country, device, browser FROM sessions WHERE ${OF_SESSIONS}
         UNION ALL
         SELECT path, referrer_host, utm_campaign, country, device, NULL FROM pageviews WHERE ${OF_PAGEVIEWS} AND ${ANONYMOUS_ENTRY}),
       counts AS (
         SELECT kinds.value AS kind, COUNT(*) AS count, CASE kinds.value
           WHEN 'entries' THEN entry WHEN 'referrers' THEN referrer_host WHEN 'campaigns' THEN utm_campaign
           WHEN 'countries' THEN country WHEN 'devices' THEN device WHEN 'browsers' THEN browser END AS name
         FROM visits CROSS JOIN json_each(?) AS kinds GROUP BY kind, name)
       SELECT kind, name, count FROM (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY kind ORDER BY count DESC, name) AS place
         FROM counts WHERE kind <> 'campaigns' OR name IS NOT NULL)
       WHERE place <= ${TABLE_ROWS} ORDER BY kind, place`,
    ).bind(...sessionsOf({ from, to }), siteId, from, to, JSON.stringify(TABLES.filter((name) => name !== "pages"))),
  ]);

  const viewDays = pageviewDays.results as PageviewDay[];
  const visitDays = sessionDays.results as SessionDay[];
  function totals(range: { from: string; to: string }, own: D1Result): Totals {
    const isIn = ({ day }: { day: string }) => day >= range.from && day <= range.to;
    const [views, sessions] = [viewDays.filter(isIn), visitDays.filter(isIn)];
    const anonymous = sum(views, (row) => row.anonymous);
    const count = sum(sessions, (row) => row.sessions);
    return {
      views: sum(views, (row) => row.views), visits: count + anonymous, anonymous, sessions: count,
      identified: sum(sessions, (row) => row.identified), returning: sum(sessions, (row) => row.returning),
      bounces: sum(sessions, (row) => row.bounces), ...(own.results[0] as Pick<Totals, "visitors" | "medianActiveMs">),
    };
  }
  const views = new Map(viewDays.map((row) => [row.day, row]));
  const visits = new Map(visitDays.map((row) => [row.day, row.sessions]));
  const tables = Object.fromEntries(TABLES.map((name) => [name, []])) as unknown as Stats["tables"];
  tables.pages = pages.results as Stats["tables"]["pages"];
  for (const { kind, name, count } of others.results as { kind: Table; name: string | null; count: number }[]) tables[kind].push({ name, count });
  return {
    current: totals({ from, to }, current),
    previous: totals(before, previous),
    days: Array.from({ length }, (_, i) => {
      const day = addDays(from, i);
      return { day, visits: (visits.get(day) ?? 0) + (views.get(day)?.anonymous ?? 0), views: views.get(day)?.views ?? 0 };
    }),
    tables,
  };
}

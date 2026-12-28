import { dayIn, momentsAround } from "@retrace/shared";
import { DEVICES } from "./filters";
import type { ClickGroup, Heatmap, HeatmapPage } from "./heatmap-types";
import { type Range, readRange, Refusal } from "./refusal";
import { oldestReplay } from "./retention";
import { db } from "./storage";

const MAX_PAGES = 200;
/** What is left out is the least clicked, and the oldest movement. */
const MAX_CLICK_GROUPS = 2000;
const MAX_GRIDS = 2000;
/** Clicks within this many percent of an element's size are shown as one. */
const GROUP_PCT = 4;

export type HeatmapQuery = Range & { path: string; device: string; view: "clicks" | "moves" | "scroll" };

export function readHeatmapQuery(params: URLSearchParams): HeatmapQuery {
  const [path, device, view] = ["path", "device", "view"].map((name) => params.get(name));
  if (!path?.startsWith("/")) throw new Refusal(400, "Choose a page", ["path"]);
  if (!device || !DEVICES.includes(device)) throw new Refusal(400, "Choose a device", ["device"]);
  if (view !== "clicks" && view !== "moves" && view !== "scroll") throw new Refusal(400, "Choose a view", ["view"]);
  return { ...readRange(params), path, device, view };
}

/** The pages that have been viewed, by device, most viewed first. Anonymous counts have no heatmap. */
export async function listPages({ siteId, from, to }: Range): Promise<HeatmapPage[]> {
  const { results } = await db().prepare(
    `SELECT path, device, COUNT(*) AS views FROM pageviews
     WHERE site_id = ? AND local_day BETWEEN ? AND ? AND session_id IS NOT NULL AND device IS NOT NULL
     GROUP BY path, device ORDER BY views DESC, path LIMIT ${MAX_PAGES}`,
  ).bind(siteId, from, to).all<HeatmapPage>();
  return results;
}

const CLICKS = `
  SELECT selector, COUNT(*) AS clicks, SUM(is_rage) AS rage, SUM(is_dead) AS dead,
    AVG(rel_x) AS relX, AVG(rel_y) AS relY, AVG(page_x_pct) AS pageXPct, AVG(page_y) AS pageY,
    SUM(COUNT(*)) OVER () AS total
  FROM clicks
  WHERE site_id = ? AND path = ? AND ts > ? AND ts < ? AND device = ?
    -- A click has the date of its page view, so that the two always belong together.
    AND (SELECT local_day FROM pageviews WHERE id = clicks.pageview_id) BETWEEN ? AND ?
  GROUP BY selector, CAST(rel_x / ${GROUP_PCT} AS INTEGER), CAST(rel_y / ${GROUP_PCT} AS INTEGER)
  ORDER BY clicks DESC, selector LIMIT ${MAX_CLICK_GROUPS}`;

// Each grid is a list of cell, count, cell, count and so on. It is added up here
// because reading it all in the Worker would take too much of its time.
const MOVES = `
  WITH grids AS (
    SELECT pageview_id, cells FROM move_grids
    WHERE site_id = ? AND path = ? AND local_day BETWEEN ? AND ? AND device = ?
    ORDER BY local_day DESC LIMIT ${MAX_GRIDS}),
  numbers AS (
    SELECT item.key % 2 AS is_count, item.value AS cell,
      LEAD(item.value) OVER (PARTITION BY pageview_id ORDER BY item.key) AS samples
    FROM grids, json_each(grids.cells) AS item)
  SELECT cell, SUM(samples) AS samples, (SELECT COUNT(*) FROM grids) AS views
  FROM numbers WHERE NOT is_count GROUP BY cell ORDER BY cell`;

export async function getHeatmap({ siteId, from, to, path, device, view }: HeatmapQuery): Promise<Heatmap> {
  const ofPage = "site_id = ? AND local_day BETWEEN ? AND ? AND path = ? AND device = ? AND session_id IS NOT NULL";
  const moments = momentsAround(from, to);
  // Wherever the site is, this is not later than the date 30 days ago there.
  const oldestDay = dayIn("Etc/GMT+12", oldestReplay());
  const details = {
    clicks: () => db().prepare(CLICKS).bind(siteId, path, moments.start, moments.end, device, from, to),
    moves: () => db().prepare(MOVES).bind(siteId, path, from, to, device),
    scroll: () => db().prepare(`SELECT max_scroll_pct AS pct, COUNT(*) AS views FROM pageviews WHERE ${ofPage} GROUP BY pct ORDER BY pct`)
      .bind(siteId, from, to, path, device),
  }[view]();
  const [totals, snapshots, answer] = await db().batch([
    db().prepare(
      `SELECT COUNT(*) AS views, AVG(MIN(100.0, 100.0 * view_h / doc_h)) FILTER (WHERE view_h > 0 AND doc_h > 0) AS firstScreenPct
       FROM pageviews WHERE ${ofPage}`,
    ).bind(siteId, from, to, path, device),
    // The newest one, whatever dates were chosen: older pages may look different by now.
    db().prepare(
      `SELECT session_id AS sessionId, id AS pageviewId FROM pageviews
       WHERE site_id = ? AND local_day >= ? AND path = ? AND device = ? AND has_snapshot
         AND (SELECT started_at FROM sessions WHERE id = pageviews.session_id) > ?
       ORDER BY started_at DESC LIMIT 1`,
    ).bind(siteId, oldestDay, path, device, oldestReplay()),
    details,
  ]);
  const heatmap = {
    ...(totals.results[0] as Pick<Heatmap, "views" | "firstScreenPct">),
    snapshot: (snapshots.results[0] as Heatmap["snapshot"] | undefined) ?? null,
  };
  if (view === "scroll") return { ...heatmap, depths: answer.results as Heatmap["depths"] };
  if (view === "moves") {
    const rows = answer.results as { cell: number; samples: number; views: number }[];
    return { ...heatmap, moves: { views: rows[0]?.views ?? 0, cells: rows.map(({ cell, samples }) => ({ cell, samples })) } };
  }
  const rows = answer.results as (ClickGroup & { total: number })[];
  return { ...heatmap, clicks: { total: rows[0]?.total ?? 0, groups: rows.map(({ total: _, ...group }) => group) } };
}

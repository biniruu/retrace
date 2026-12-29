import { env } from "cloudflare:workers";
import {
  browserOf, cleanPath, DAY_MS, dayIn, deviceOf, type EventBatch, isBot, MAX_EVENTS_BYTES, parseBatch, QUICK_BACK_MS, systemOf, type TrackerEvent,
} from "@retrace/shared";
import { bodySize, reply } from "./http.ts";
import { findSite, type Site } from "./sites.ts";


// Every statement below gives the same result when a batch arrives twice, late
// or out of order: rows are inserted once, totals only grow, and the session's
// own totals are counted again. Each checks the site as well as the ID, so that
// nothing is added to another site's visit. A page view that was first counted
// anonymously joins the session that starts when its visitor accepts.

const insertSession = `
  INSERT OR IGNORE INTO sessions
    (id, site_id, started_at, last_seen_at, local_day, entry_path, exit_path,
     referrer_host, utm_source, utm_medium, utm_campaign, country, device, browser, os)
  VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`;

const upsertPageview = `
  INSERT INTO pageviews
    (id, site_id, session_id, path, started_at, local_day, is_entry,
     referrer_host, utm_source, utm_medium, utm_campaign, country, device, active_ms, max_scroll_pct, doc_w, doc_h, view_h)
  SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18
  WHERE ?3 IS NULL OR EXISTS (SELECT 1 FROM sessions WHERE id = ?3 AND site_id = ?2)
  ON CONFLICT (id) DO UPDATE SET
    session_id = COALESCE(session_id, excluded.session_id),
    is_entry = MAX(is_entry, excluded.is_entry),
    active_ms = MAX(active_ms, excluded.active_ms),
    max_scroll_pct = MAX(max_scroll_pct, excluded.max_scroll_pct),
    doc_w = MAX(doc_w, excluded.doc_w),
    doc_h = MAX(doc_h, excluded.doc_h),
    view_h = MAX(view_h, excluded.view_h)
  WHERE site_id = excluded.site_id AND (session_id IS NULL OR session_id IS excluded.session_id)`;

const insertClick = `
  INSERT INTO clicks
    (id, site_id, session_id, pageview_id, path, ts, device, selector, rel_x, rel_y, page_x_pct, page_y, is_rage, is_dead)
  SELECT ?1, site_id, session_id, id, path, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13
  FROM pageviews WHERE id = ?2 AND session_id = ?3 AND site_id = ?4
  ON CONFLICT (id) DO UPDATE SET is_dead = 1
  WHERE excluded.is_dead AND NOT is_dead AND session_id = excluded.session_id AND site_id = excluded.site_id`;

const upsertMoves = `
  INSERT INTO move_grids (pageview_id, site_id, path, device, local_day, cells, samples)
  SELECT id, site_id, path, ?4, local_day, ?5, ?6
  FROM pageviews WHERE id = ?1 AND session_id = ?2 AND site_id = ?3
  ON CONFLICT (pageview_id) DO UPDATE SET cells = excluded.cells, samples = excluded.samples
  WHERE excluded.samples > samples`;

const insertCustom = `
  INSERT OR IGNORE INTO events (id, site_id, session_id, pageview_id, ts, local_day, name, source, props)
  SELECT ?1, site_id, session_id, id, ?5, ?6, ?7, ?8, ?9
  FROM pageviews WHERE id = ?2 AND session_id = ?3 AND site_id = ?4`;

const updateSession = `
  UPDATE sessions SET
    visitor_id = COALESCE(visitor_id, ?3),
    is_returning = MAX(is_returning, ?3 IS NOT NULL AND EXISTS (
      SELECT 1 FROM sessions AS earlier
      WHERE earlier.visitor_id = ?3 AND earlier.site_id = ?2 AND earlier.started_at < sessions.started_at)),
    pageview_count = totals.pageviews,
    active_ms = totals.active,
    last_seen_at = MAX(last_seen_at, totals.last_seen),
    exit_path = COALESCE(
      (SELECT path FROM pageviews WHERE session_id = ?1 ORDER BY started_at DESC, id LIMIT 1), exit_path),
    rage_count = (SELECT COUNT(*) FROM clicks WHERE session_id = ?1 AND is_rage),
    dead_count = (SELECT COUNT(*) FROM clicks WHERE session_id = ?1 AND is_dead),
    -- The same rule as quickBacks() in packages/shared/src/signals.ts.
    quick_back_count = (
      SELECT COUNT(*) FROM (
        SELECT path, LAG(path) OVER visit AS last_path, LAG(active_ms) OVER visit AS last_active,
          LAG(path, 2) OVER visit AS path_before
        FROM pageviews WHERE session_id = ?1 WINDOW visit AS (ORDER BY started_at, id))
      WHERE path = path_before AND path <> last_path AND last_active < ${QUICK_BACK_MS})
  FROM (
    SELECT COUNT(*) AS pageviews, COALESCE(SUM(active_ms), 0) AS active,
      COALESCE(MAX(started_at + active_ms), 0) AS last_seen
    FROM pageviews WHERE session_id = ?1
  ) AS totals
  WHERE sessions.id = ?1 AND sessions.site_id = ?2`;

/** Two letters, or null where Cloudflare does not know: "XX", or "T1" for Tor. */
const countryOf = (request: Request) => {
  const country = request.cf?.country;
  return typeof country === "string" && /^(?!XX)[A-Z]{2}$/.test(country) ? country : null;
};

function statements(batch: EventBatch, site: Site, request: Request): D1PreparedStatement[] {
  const now = Date.now();
  // A wrong clock on the visitor's device must not create rows that never expire.
  const plausible = (ms: number) => (Math.abs(now - ms) <= DAY_MS ? ms : now);
  // Swedish dates are written YYYY-MM-DD.
  const localDay = (ms: number) => dayIn(site.timezone, ms);
  // The tracker has done this already. Whatever sent this may not be the tracker.
  const clean = (path: string) => cleanPath(`https://site.invalid${path}`, site.allowedParams);

  const sql = (query: string, ...values: unknown[]) => env.DB.prepare(query).bind(...values);
  const country = countryOf(request);
  const device = deviceOf(batch.viewport);
  const { session } = batch;
  const sessionId = session?.id ?? null;

  const store = (event: TrackerEvent): D1PreparedStatement => {
    switch (event.type) {
      case "pageview": {
        const ms = plausible(event.startedAt);
        return sql(
          upsertPageview, event.id, site.id, sessionId, clean(event.path), ms, localDay(ms), Number(event.isEntry),
          event.referrerHost, event.utmSource, event.utmMedium, event.utmCampaign, country, device,
          event.activeMs, event.maxScrollPct, event.docW, event.docH, event.viewH,
        );
      }
      case "click":
        return sql(
          insertClick, event.id, event.pageviewId, sessionId, site.id, plausible(event.ts), device, event.selector,
          event.relX, event.relY, event.pageXPct, event.pageY, Number(event.isRage), Number(event.isDead),
        );
      case "move": {
        // By cell, which the database adds up far faster than a list of pairs.
        const grid: Record<number, number> = {};
        let samples = 0;
        for (let i = 0; i < event.cells.length; i += 2) {
          const [cell, count] = [event.cells[i], event.cells[i + 1]];
          grid[cell] = (grid[cell] ?? 0) + count;
          samples += count;
        }
        return sql(upsertMoves, event.pageviewId, sessionId, site.id, device, JSON.stringify(grid), samples);
      }
      case "custom": {
        const ms = plausible(event.ts);
        return sql(
          insertCustom, event.id, event.pageviewId, sessionId, site.id, ms, localDay(ms), event.name, event.source,
          event.props && JSON.stringify(event.props),
        );
      }
    }
  };

  // The other types take their path from the page view, so it has to be there first.
  const events = batch.events.toSorted((a, b) => Number(b.type === "pageview") - Number(a.type === "pageview")).map(store);
  if (!session) return events;

  const startedAt = plausible(session.startedAt);
  const userAgent = request.headers.get("user-agent") ?? "";
  return [
    sql(
      insertSession, session.id, site.id, startedAt, localDay(startedAt), clean(session.entryPath),
      session.referrerHost, session.utmSource, session.utmMedium, session.utmCampaign,
      country, device, browserOf(userAgent), systemOf(userAgent),
    ),
    ...events,
    sql(updateSession, session.id, site.id, session.visitorId),
  ];
}

/** `POST /v1/events`: store a batch. */
export async function postEvents(request: Request): Promise<Response> {
  if (isBot(request.headers.get("user-agent") ?? "")) return reply(403);
  if (bodySize(request, MAX_EVENTS_BYTES) === null) return reply(413);

  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return reply(400);
  }
  const batch = parseBatch(body);
  if (!batch) return reply(400);

  const site = await findSite(request, batch.site);
  if (typeof site === "number") return reply(site);

  await env.DB.batch(statements(batch, site, request));
  return reply(204);
}

import { env } from "cloudflare:workers";
import { cleanPath, MAX_EVENTS_BYTES, parseBatch } from "@retrace/shared";
import { bodySize, reply } from "./http.ts";
import { findSite } from "./sites.ts";

const DAY_MS = 86_400_000;

/** `POST /v1/events`: store a batch. Sending it again changes nothing. */
export async function postEvents(request: Request): Promise<Response> {
  if (bodySize(request, MAX_EVENTS_BYTES) === null) return reply(413);

  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return reply(400);
  }
  const batch = parseBatch(body);
  // Anonymous page counts and the other event types are not stored yet.
  if (!batch?.session) return reply(400);

  const site = await findSite(request, batch.site);
  if (typeof site === "number") return reply(site);

  const now = Date.now();
  // A wrong clock on the visitor's device must not create rows that never expire.
  const plausible = (ms: number) => (Math.abs(now - ms) <= DAY_MS ? ms : now);
  // Swedish dates are written YYYY-MM-DD.
  const days = new Intl.DateTimeFormat("sv-SE", { timeZone: site.timezone });
  const localDay = (ms: number) => days.format(ms);

  // The tracker has done this already. Whatever sent this may not be the tracker.
  const clean = (path: string) => cleanPath(`https://site.invalid${path}`, site.allowedParams);

  const { session } = batch;
  const events = batch.events.filter((event) => event.type === "pageview");
  const startedAt = plausible(session.startedAt);
  const insertPageview = env.DB.prepare(
    // Nothing is added to a session that belongs to another site.
    `INSERT OR IGNORE INTO pageviews (id, site_id, session_id, path, started_at, local_day, is_entry)
     SELECT ?1, site_id, id, ?4, ?5, ?6, ?7 FROM sessions WHERE id = ?3 AND site_id = ?2`,
  );

  await env.DB.batch([
    env.DB.prepare(
      `INSERT OR IGNORE INTO sessions
         (id, site_id, started_at, last_seen_at, local_day, entry_path, exit_path)
       VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?5)`,
    ).bind(session.id, site.id, startedAt, localDay(startedAt), clean(session.entryPath)),
    ...events.map((event) => {
      const ms = plausible(event.startedAt);
      return insertPageview.bind(
        event.id, site.id, session.id, clean(event.path), ms, localDay(ms), Number(event.isEntry),
      );
    }),
    // Counted again from the page views each time, so a retry cannot count twice.
    env.DB.prepare(
      `UPDATE sessions SET
         pageview_count = (SELECT COUNT(*) FROM pageviews WHERE session_id = ?1),
         last_seen_at = MAX(last_seen_at,
           COALESCE((SELECT MAX(started_at) FROM pageviews WHERE session_id = ?1), 0)),
         exit_path = COALESCE(
           (SELECT path FROM pageviews WHERE session_id = ?1 ORDER BY started_at DESC LIMIT 1),
           exit_path)
       WHERE id = ?1 AND site_id = ?2`,
    ).bind(session.id, site.id),
  ]);
  return reply(204);
}

import { momentsAround, parseClickEventRule } from "@retrace/shared";
import type { ClickEvent, EventCount } from "./event-types";
import { type Range, Refusal } from "./refusal";
import { db } from "./storage";
import { now } from "./now";

const MAX_NAMES = 200;
/** As many as the ingest Worker sends to a site. */
const MAX_CLICK_EVENTS = 100;

/**
 * Every event with its counts, most frequent first. It goes from one name to the
 * next in the index, so that it reads only the events of these dates.
 */
export async function countEvents({ siteId, from, to }: Range): Promise<EventCount[]> {
  const { start, end } = momentsAround(from, to);
  const { results } = await db().prepare(
    `WITH RECURSIVE names (name) AS (
       SELECT MIN(name) FROM events WHERE site_id = ?1
       UNION ALL
       SELECT (SELECT MIN(name) FROM events WHERE site_id = ?1 AND name > names.name) FROM names WHERE name IS NOT NULL LIMIT ${MAX_NAMES})
     SELECT events.name, source, COUNT(*) AS events, COUNT(DISTINCT session_id) AS sessions
     FROM names CROSS JOIN events ON events.site_id = ?1 AND events.name = names.name AND ts > ?2 AND ts < ?3
     WHERE local_day BETWEEN ?4 AND ?5
     GROUP BY events.name, source ORDER BY events DESC, events.name, source`,
  ).bind(siteId, start, end, from, to).all<EventCount>();
  return results;
}

export async function listClickEvents(siteId: string): Promise<ClickEvent[]> {
  const { results } = await db().prepare(
    "SELECT id, name, selector, created_at AS createdAt FROM click_events WHERE site_id = ? ORDER BY name",
  ).bind(siteId).all<ClickEvent>();
  return results;
}

/** Add a click event, and return its ID. The page has checked that the selector is one. */
export async function addClickEvent(siteId: string, body: Record<string, unknown>): Promise<string> {
  const rule = parseClickEventRule(body);
  if (!rule) throw new Refusal(400, "Give a name of 1 to 64 characters, and a selector", ["name", "selector"]);
  const id = crypto.randomUUID().replaceAll("-", "");
  const { meta } = await db().prepare(
    `INSERT INTO click_events (id, site_id, name, selector, created_at)
     SELECT ?1, id, ?3, ?4, ?5 FROM sites WHERE id = ?2
       AND NOT EXISTS (SELECT 1 FROM click_events WHERE site_id = ?2 AND name = ?3)
       AND (SELECT COUNT(*) FROM click_events WHERE site_id = ?2) < ${MAX_CLICK_EVENTS}`,
  ).bind(id, siteId, rule.name, rule.selector, now()).run();
  if (meta.changes === 0) throw new Refusal(409, `The name is already in use, or the site has ${MAX_CLICK_EVENTS} click events`, ["name"]);
  return id;
}

/** Stop recording a click event. What it recorded stays. */
export async function deleteClickEvent(id: string) {
  const { meta } = await db().prepare("DELETE FROM click_events WHERE id = ?").bind(id).run();
  if (meta.changes === 0) throw new Refusal(404, "There is no such click event");
}

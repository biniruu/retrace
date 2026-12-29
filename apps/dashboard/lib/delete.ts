import { DELETE_SESSION, isId, replayPrefix } from "@retrace/shared";
import { db, replays } from "./storage";

type Session = { id: string; siteId: string };

/** Delete sessions with everything that belongs to them. */
async function deleteAll(sessions: Session[]) {
  // The rows go first: without them, no more chunks are accepted.
  await db().batch(sessions.flatMap(({ id, siteId }) => DELETE_SESSION.map((sql) => db().prepare(sql).bind(id, siteId))));
  for (const { id, siteId } of sessions) {
    const prefix = replayPrefix(siteId, id);
    for (;;) {
      const { objects, truncated } = await replays().list({ prefix });
      if (objects.length > 0) await replays().delete(objects.map((object) => object.key));
      if (!truncated) break;
    }
  }
}

/** Returns false if there is no such session. */
export async function deleteSession(id: string): Promise<boolean> {
  const siteId = isId(id) ? await db().prepare("SELECT site_id FROM sessions WHERE id = ?").bind(id).first<string>("site_id") : null;
  if (siteId === null) return false;
  await deleteAll([{ id, siteId }]);
  return true;
}

/** One request may make 50 queries and 50 other calls on the free plan, and a session needs up to 5 and 2. */
const SESSIONS_AT_ONCE = 8;

/** Delete some of a visitor's sessions. Returns how many are left, to be deleted by asking again. */
export async function deleteVisitor(visitorId: string): Promise<{ deleted: number; left: number }> {
  if (!isId(visitorId)) return { deleted: 0, left: 0 };
  const { results } = await db().prepare(
    `SELECT id, site_id AS siteId, COUNT(*) OVER () AS total FROM sessions WHERE visitor_id = ? LIMIT ${SESSIONS_AT_ONCE}`,
  ).bind(visitorId).all<Session & { total: number }>();
  if (results.length > 0) await deleteAll(results);
  return { deleted: results.length, left: (results[0]?.total ?? 0) - results.length };
}

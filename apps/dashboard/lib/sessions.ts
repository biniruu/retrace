import { DAY_MS, isId, momentsAround, replayKey, replayPrefix } from "@retrace/shared";
import type { Range } from "./refusal";
import { db, replays } from "./storage";

const RETENTION_MS = 30 * DAY_MS;

export type SessionRow = {
  id: string;
  startedAt: number;
  entryPath: string;
  pageviews: number;
  chunks: number;
};

export type Chunk = { pageviewId: string; seq: number };

/** A site's newest visits in a range of dates, as far as their replays can still exist. */
export async function listSessions({ siteId, from, to }: Range): Promise<SessionRow[]> {
  // The index is on the time. The date is the exact limit, in the site's time zone.
  const { start, end } = momentsAround(from, to);
  const { results } = await db()
    .prepare(
      `SELECT id, started_at AS startedAt, entry_path AS entryPath, pageview_count AS pageviews, replay_chunks AS chunks
       FROM sessions WHERE site_id = ? AND started_at >= ? AND started_at < ? AND local_day BETWEEN ? AND ?
       ORDER BY started_at DESC LIMIT 50`,
    )
    .bind(siteId, Math.max(start, Date.now() - RETENTION_MS), end, from, to)
    .all<SessionRow>();
  return results;
}

/** The site a session belongs to, or null if there is no such session. */
async function siteOf(sessionId: string): Promise<string | null> {
  if (!isId(sessionId)) return null;
  return db().prepare("SELECT site_id FROM sessions WHERE id = ?").bind(sessionId).first<string>("site_id");
}

/** The stored chunks of a session, by page view and number, or null for an unknown session. */
export async function listChunks(sessionId: string): Promise<Chunk[] | null> {
  const siteId = await siteOf(sessionId);
  if (siteId === null) return null;
  const prefix = replayPrefix(siteId, sessionId);
  const chunks: Chunk[] = [];
  let cursor: string | undefined;
  do {
    const page = await replays().list({ prefix, cursor });
    for (const { key } of page.objects) {
      const [pageviewId, file] = key.slice(prefix.length).split("/");
      chunks.push({ pageviewId, seq: Number.parseInt(file, 10) });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return chunks;
}

/** One chunk as the tracker sent it, or null if it is not stored. */
export async function getChunk(sessionId: string, pageviewId: string, seq: string) {
  if (!isId(pageviewId) || !/^\d{1,5}$/.test(seq)) return null;
  const siteId = await siteOf(sessionId);
  if (siteId === null) return null;
  for (const encoding of ["gz", "json"] as const) {
    const object = await replays().get(replayKey(siteId, sessionId, pageviewId, Number(seq), encoding));
    if (object) return { body: object.body, encoding };
  }
  return null;
}

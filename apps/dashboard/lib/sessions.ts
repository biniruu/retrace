import { isId, replayKey, replayPrefix } from "@retrace/shared";
import { db, replays } from "./storage";

const RETENTION_MS = 30 * 86_400_000;

export type SessionRow = {
  id: string;
  site: string;
  startedAt: number;
  entryPath: string;
  pageviews: number;
  chunks: number;
};

export type Chunk = { pageviewId: string; seq: number };

/** The newest visits of every site. */
export async function listSessions(): Promise<SessionRow[]> {
  // CROSS JOIN makes SQLite start from the few sites, so that each one's visits
  // are found by index instead of reading the whole table.
  const { results } = await db()
    .prepare(
      `SELECT s.id, sites.name AS site, s.started_at AS startedAt, s.entry_path AS entryPath,
              s.pageview_count AS pageviews, s.replay_chunks AS chunks
       FROM sites CROSS JOIN sessions s ON s.site_id = sites.id AND s.started_at >= ?
       ORDER BY s.started_at DESC LIMIT 50`,
    )
    .bind(Date.now() - RETENTION_MS)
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

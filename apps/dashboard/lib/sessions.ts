import { isId, replayKey, replayPrefix } from "@retrace/shared";
import type { SessionFilter } from "./filters";
import { Refusal } from "./refusal";
import { oldestReplay } from "./retention";
import { db, replays } from "./storage";

const PAGE_SIZE = 50;

export type SessionRow = {
  id: string; startedAt: number; country: string | null; device: string | null; entryPath: string; referrer: string | null;
  isReturning: number; pageviews: number; activeMs: number; rage: number; dead: number; quick: number; chunks: number;
};

const SESSION_COLUMNS = `id, started_at AS startedAt, country, device, entry_path AS entryPath, referrer_host AS referrer,
  is_returning AS isReturning, pageview_count AS pageviews, active_ms AS activeMs, rage_count AS rage, dead_count AS dead,
  quick_back_count AS quick, replay_chunks AS chunks`;

export type Chunk = { pageviewId: string; seq: number };

/**
 * One page of sessions, newest first. `before` is where the last page ended: a
 * place in time, so that visits which arrive in between move nothing.
 */
export async function listSessions({ conditions, values }: SessionFilter, before: string | null) {
  const cursor = before === null ? null : /^(\d{1,15})-([0-9a-f]{32})$/.exec(before);
  if (before !== null && !cursor) throw new Refusal(400, "The page is not valid", ["before"]);
  const [time, id] = cursor ? [Number(cursor[1]), cursor[2]] : [];
  const { results } = await db().prepare(
    `SELECT ${SESSION_COLUMNS} FROM sessions
     WHERE ${[...conditions, ...(cursor ? ["started_at <= ?", "(started_at < ? OR id < ?)"] : [])].join(" AND ")}
     ORDER BY started_at DESC, id DESC LIMIT ${PAGE_SIZE + 1}`,
  ).bind(...values, ...(cursor ? [time!, time!, id!] : [])).all<SessionRow>();
  const sessions = results.slice(0, PAGE_SIZE);
  const last = sessions.at(-1);
  return { sessions, next: last && results.length > PAGE_SIZE ? `${last.startedAt}-${last.id}` : null };
}

/** The site of a session whose replay may still be shown, or null if there is no such session. */
async function siteOf(sessionId: string): Promise<string | null> {
  if (!isId(sessionId)) return null;
  return db().prepare("SELECT site_id FROM sessions WHERE id = ? AND started_at > ?").bind(sessionId, oldestReplay()).first<string>("site_id");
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

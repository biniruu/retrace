import { isId, replayKey, replayPrefix } from "@retrace/shared";
import type { SessionFilter } from "./filters";
import { Refusal } from "./refusal";
import { oldestReplay } from "./retention";
import type { Chunk, SessionDetails, SessionRow } from "./session-types";
import { db, replays } from "./storage";

const PAGE_SIZE = 50;

const SESSION_COLUMNS = `id, started_at AS startedAt, country, device, entry_path AS entryPath, referrer_host AS referrer,
  is_returning AS isReturning, pageview_count AS pageviews, active_ms AS activeMs, rage_count AS rage, dead_count AS dead,
  quick_back_count AS quick, replay_chunks AS chunks`;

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

/**
 * The recorded visits just before and after a session in the same list. "Newer"
 * is the one above it there.
 */
export async function neighborsOf(sessionId: string, { conditions, values }: SessionFilter) {
  if (!isId(sessionId)) return null;
  const time = await db().prepare("SELECT started_at FROM sessions WHERE id = ?").bind(sessionId).first<number>("started_at");
  if (time === null) return null;
  const find = (side: "<" | ">", order: "ASC" | "DESC") => db().prepare(
    `SELECT id FROM sessions
     WHERE ${conditions.join(" AND ")} AND replay_chunks > 0 AND started_at ${side}= ? AND (started_at ${side} ? OR id ${side} ?)
     ORDER BY started_at ${order}, id ${order} LIMIT 1`,
  ).bind(...values, time, time, sessionId);
  const [newer, older] = await db().batch<{ id: string }>([find(">", "ASC"), find("<", "DESC")]);
  return { newer: newer.results[0]?.id ?? null, older: older.results[0]?.id ?? null };
}

/** Everything about one session but its recording, or null if there is no such session. */
export async function getSession(sessionId: string): Promise<SessionDetails | null> {
  if (!isId(sessionId)) return null;
  const [sessions, pageviews, clicks, events] = await db().batch([
    db().prepare(`SELECT ${SESSION_COLUMNS}, last_seen_at AS lastSeenAt, browser, os, visitor_id AS visitorId, site_id AS siteId
      FROM sessions WHERE id = ? AND started_at > ?`).bind(sessionId, oldestReplay()),
    db().prepare(`SELECT id, path, started_at AS startedAt, active_ms AS activeMs
      FROM pageviews WHERE session_id = ? ORDER BY started_at, id`).bind(sessionId),
    db().prepare(`SELECT ts, selector, is_rage AS isRage, is_dead AS isDead
      FROM clicks WHERE session_id = ? AND (is_rage OR is_dead) ORDER BY ts`).bind(sessionId),
    db().prepare("SELECT ts, name, props FROM events WHERE session_id = ? ORDER BY ts").bind(sessionId),
  ]);
  const [found] = sessions.results as (SessionDetails["session"] & { siteId: string })[];
  if (!found) return null;
  const { siteId, ...session } = found;
  return {
    session,
    pageviews: pageviews.results as SessionDetails["pageviews"],
    clicks: clicks.results as SessionDetails["clicks"],
    events: events.results as SessionDetails["events"],
    chunks: await listChunks(siteId, sessionId),
  };
}

/** The site of a session whose replay may still be shown, or null if there is no such session. */
async function siteOf(sessionId: string): Promise<string | null> {
  if (!isId(sessionId)) return null;
  return db().prepare("SELECT site_id FROM sessions WHERE id = ? AND started_at > ?").bind(sessionId, oldestReplay()).first<string>("site_id");
}

/** The stored chunks of a session, by page view and number. */
async function listChunks(siteId: string, sessionId: string): Promise<Chunk[]> {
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

import { env } from "cloudflare:workers";
import { DAILY_REPLAY_BYTES, isBot, isId, isSiteKey, MAX_CHUNK_BYTES, replayKey, SESSION_REPLAY_BYTES } from "@retrace/shared";
import { bodySize, reply } from "./http.ts";
import { findSite } from "./sites.ts";

const PATH = /^\/v1\/replay\/([^/]+)\/([^/]+)\/([^/]+)\/(\d{1,5})$/;

/**
 * Add a chunk to the session's total and the day's. Both change or neither
 * does, and neither ever passes its cap.
 */
async function count(siteId: string, sessionId: string, size: number, more: D1PreparedStatement[]): Promise<204 | 404 | 413> {
  // Over a cap, the new total is NULL. The columns forbid that, so the statement
  // fails, and D1 then undoes the whole batch.
  try {
    const [session] = await env.DB.batch([
      env.DB.prepare(
        `UPDATE sessions SET
           replay_bytes = CASE WHEN replay_bytes + ?3 <= ?4 THEN replay_bytes + ?3 END,
           replay_chunks = replay_chunks + 1
         WHERE id = ?1 AND site_id = ?2`,
      ).bind(sessionId, siteId, size, SESSION_REPLAY_BYTES),
      env.DB.prepare(
        `INSERT INTO usage_daily (day, replay_bytes, replay_chunks)
         SELECT date('now'), ?3, 1 FROM sessions WHERE id = ?1 AND site_id = ?2
         ON CONFLICT (day) DO UPDATE SET
           replay_bytes = CASE WHEN replay_bytes + ?3 <= ?4 THEN replay_bytes + ?3 END,
           replay_chunks = replay_chunks + 1`,
      ).bind(sessionId, siteId, size, DAILY_REPLAY_BYTES),
      ...more,
    ]);
    return session.meta.changes === 0 ? 404 : 204;
  } catch (error) {
    if (String(error).includes("NOT NULL constraint failed")) return 413;
    throw error;
  }
}

/** `POST /v1/replay/:siteKey/:sessionId/:pageviewId/:seq`: store one chunk as it arrived. */
export async function postReplay(request: Request, url: URL): Promise<Response> {
  if (isBot(request.headers.get("user-agent") ?? "")) return reply(403);
  const [, siteKey, sessionId, pageviewId, seq] = url.pathname.match(PATH) ?? [];
  const encoding = url.searchParams.get("enc");
  if (!isSiteKey(siteKey) || !isId(sessionId) || !isId(pageviewId) || (encoding !== "gz" && encoding !== "json")) {
    return reply(400);
  }
  const size = bodySize(request, MAX_CHUNK_BYTES);
  if (size === null || request.body === null) return reply(413);

  const site = await findSite(request, siteKey);
  if (typeof site === "number") return reply(site);

  // The first chunk of a page always begins with a full snapshot, which a heatmap can use.
  const mark = env.DB.prepare("UPDATE pageviews SET has_snapshot = 1 WHERE id = ? AND session_id = ? AND site_id = ?").bind(pageviewId, sessionId, site.id);
  const status = await count(site.id, sessionId, size, Number(seq) === 0 ? [mark] : []);
  if (status === 204) {
    await env.REPLAYS.put(replayKey(site.id, sessionId, pageviewId, Number(seq), encoding), request.body);
  }
  return reply(status);
}

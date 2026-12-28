import { env } from "cloudflare:workers";
import { DELETE_SESSION, isId, isSiteKey, replayPrefix } from "@retrace/shared";
import { bodySize, reply } from "./http.ts";
import { findSite } from "./sites.ts";

/** `POST /v1/forget`: delete a session after its visitor has opted out. Its random ID is what proves whose it is. */
export async function postForget(request: Request): Promise<Response> {
  if (bodySize(request, 1024) === null) return reply(413);
  let body: { site?: unknown; session?: unknown } | null;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return reply(400);
  }
  const { site: siteKey, session } = body ?? {};
  if (!isSiteKey(siteKey) || !isId(session)) return reply(400);

  const site = await findSite(request, siteKey);
  if (typeof site === "number") return reply(site);

  // The rows go first: without them, no more chunks are accepted. The files are
  // looked for even if there are no rows, in case an earlier try stopped halfway.
  await env.DB.batch(DELETE_SESSION.map((sql) => env.DB.prepare(sql).bind(session, site.id)));
  const prefix = replayPrefix(site.id, session);
  for (;;) {
    const { objects, truncated } = await env.REPLAYS.list({ prefix });
    if (objects.length > 0) await env.REPLAYS.delete(objects.map((object) => object.key));
    if (!truncated) return reply(204);
  }
}

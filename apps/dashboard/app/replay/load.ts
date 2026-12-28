import type { Chunk, SessionDetails } from "../../lib/session-types";
import { joinChunks, type Part, type ReplayEvent } from "./timeline";

export async function loadChunk(sessionId: string, { pageviewId, seq }: Chunk, signal: AbortSignal): Promise<ReplayEvent[]> {
  const res = await fetch(`/api/sessions/${sessionId}/chunks/${pageviewId}/${seq}`, { signal });
  if (!res.ok || !res.body) throw new Error(`Error ${res.status}`);
  if (res.headers.get("content-type") !== "application/gzip") return res.json();
  // The compressed bytes come from the tracker, so they are opened here and not on the server.
  return new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json();
}

/** The recording of a session, one page view after another. The first comes as soon as it is here. */
export async function* loadParts({ session, pageviews, chunks }: SessionDetails, signal: AbortSignal): AsyncGenerator<Part> {
  const load = async (i: number) => {
    const own = chunks.filter((chunk) => chunk.pageviewId === pageviews[i].id);
    const loaded = await Promise.all(own.map(async (chunk) => ({
      seq: chunk.seq, events: await loadChunk(session.id, chunk, signal).catch(() => null),
    })));
    signal.throwIfAborted();
    return joinChunks(pageviews[i], loaded, pageviews[i + 1]?.startedAt);
  };
  if (pageviews.length === 0) return;
  yield await load(0);
  const others = pageviews.slice(1).map((_, i) => load(i + 1));
  // Stopping early leaves nobody to hear of these.
  for (const other of others) other.catch(() => {});
  for (const other of others) yield await other;
}

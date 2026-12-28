import type { Chunk } from "../../lib/sessions";
import { getJson } from "../ui/use-api";

export type ReplayEvent = { type: number; timestamp: number; data: unknown };

async function loadChunk(sessionId: string, { pageviewId, seq }: Chunk, signal: AbortSignal): Promise<ReplayEvent[]> {
  const res = await fetch(`/api/sessions/${sessionId}/chunks/${pageviewId}/${seq}`, { signal });
  if (!res.ok || !res.body) throw new Error(`Error ${res.status}`);
  if (res.headers.get("content-type") !== "application/gzip") return res.json();
  // The compressed bytes come from the tracker, so they are opened here and not on the server.
  return new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).json();
}

/** Every event of a session in order, and how many chunks could not be read. */
export async function loadEvents(sessionId: string, signal: AbortSignal) {
  const { chunks } = await getJson<{ chunks: Chunk[] }>(`/api/sessions/${sessionId}`, signal);
  const loaded = await Promise.allSettled(chunks.map((chunk) => loadChunk(sessionId, chunk, signal)));
  signal.throwIfAborted();
  return {
    events: loaded
      .flatMap((result) => (result.status === "fulfilled" ? result.value : []))
      .sort((a, b) => a.timestamp - b.timestamp),
    missing: loaded.filter((result) => result.status === "rejected").length,
  };
}

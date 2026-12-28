export const MAX_CHUNK_BYTES = 5_000_000;
export const SESSION_REPLAY_BYTES = 20_000_000;
/** Across all sites. This is what keeps R2 inside its free 10 GB: do not raise it. */
export const DAILY_REPLAY_BYTES = 300_000_000;

/** `gz` is gzipped JSON; `json` is sent as is when a page closes. */
export type ChunkEncoding = "gz" | "json";

/** Every chunk of a session starts with this. */
export const replayPrefix = (siteId: string, sessionId: string) => `replays/${siteId}/${sessionId}/`;

/** Where a chunk is stored in R2. Padded, so listing a page view returns its chunks in order. */
export const replayKey = (
  siteId: string, sessionId: string, pageviewId: string, seq: number, encoding: ChunkEncoding,
) => `${replayPrefix(siteId, sessionId)}${pageviewId}/${String(seq).padStart(5, "0")}.${encoding}`;

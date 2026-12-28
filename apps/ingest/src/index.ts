import { env } from "cloudflare:workers";
import { cleanUp } from "./cleanup.ts";
import { getConfig } from "./config.ts";
import { postEvents } from "./events.ts";
import { postForget } from "./forget.ts";
import { bodySize } from "./http.ts";
import { postReplay } from "./replay.ts";

// Milestone 0 probes. They do the same kind of work as the real endpoints in
// SPEC.md section 6, so their CPU cost is representative. No visitor data.

const MAX_EVENTS_BYTES = 64 * 1024;
const MAX_CHUNK_BYTES = 5 * 1024 * 1024;
const DAILY_CAP_BYTES = 300 * 1024 * 1024;
const RETENTION_DAYS = 365;
const DAY_MS = 86_400_000;

type ProbeRow = { id: string; day: string; path: string; active_ms: number };

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function isProbeRow(value: unknown): value is ProbeRow {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === "string" && /^[0-9a-f]{32}$/.test(row.id) &&
    typeof row.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(row.day) &&
    typeof row.path === "string" && row.path.length <= 512 &&
    Number.isInteger(row.active_ms) && (row.active_ms as number) >= 0
  );
}

/** Parse, validate and insert a JSON batch, ignoring duplicates. */
async function probeEvents(request: Request): Promise<Response> {
  if (bodySize(request, MAX_EVENTS_BYTES) === null) return new Response(null, { status: 413 });

  let rows: unknown;
  try {
    rows = JSON.parse(await request.text());
  } catch {
    return new Response(null, { status: 400 });
  }
  if (!Array.isArray(rows) || rows.length === 0 || !rows.every(isProbeRow)) {
    return new Response(null, { status: 400 });
  }

  const insert = env.DB.prepare(
    "INSERT OR IGNORE INTO probe_rows (id, day, path, active_ms) VALUES (?, ?, ?, ?)",
  );
  await env.DB.batch(rows.map((r) => insert.bind(r.id, r.day, r.path, r.active_ms)));
  return new Response(null, { status: 204 });
}

/** Count the bytes against the daily cap, then store the body without reading it. */
async function probeChunk(request: Request, key: string): Promise<Response> {
  const size = bodySize(request, MAX_CHUNK_BYTES);
  if (size === null || request.body === null) return new Response(null, { status: 413 });

  const counted = await env.DB.prepare(
    `INSERT INTO probe_usage (day, bytes) VALUES (?1, ?2)
     ON CONFLICT (day) DO UPDATE SET bytes = bytes + ?2 WHERE bytes + ?2 <= ?3`,
  )
    .bind(utcDay(Date.now()), size, DAILY_CAP_BYTES)
    .run();
  if (counted.meta.changes === 0) return new Response(null, { status: 413 });

  await env.REPLAYS.put(`probe/${key}.gz`, request.body);
  return new Response(null, { status: 204 });
}

const encode = (text: string) => new TextEncoder().encode(text);

/** Refuses everything while no token is configured. */
function hasProbeToken(request: Request): boolean {
  const expected = encode(env.PROBE_TOKEN ?? "");
  const given = encode(request.headers.get("x-probe-token") ?? "");
  return (
    expected.byteLength > 0 &&
    expected.byteLength === given.byteLength &&
    crypto.subtle.timingSafeEqual(expected, given)
  );
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (request.method === "GET" && pathname === "/health") return new Response("ok");
    if (request.method === "GET" && pathname.startsWith("/v1/config/")) return getConfig(pathname.slice(11));
    if (request.method === "POST" && pathname === "/v1/events") return postEvents(request);
    if (request.method === "POST" && pathname === "/v1/forget") return postForget(request);
    if (request.method === "POST" && pathname.startsWith("/v1/replay/")) return postReplay(request, url);

    // Everything below is a milestone 0 probe.
    if (!hasProbeToken(request)) return new Response(null, { status: 401 });
    if (request.method === "POST" && pathname === "/probe/events") return probeEvents(request);

    const chunk = pathname.match(/^\/probe\/chunk\/([0-9a-z-]{1,64})$/);
    if (request.method === "POST" && chunk) return probeChunk(request, chunk[1]);

    return new Response(null, { status: 404 });
  },

  async scheduled(controller) {
    await cleanUp(controller.scheduledTime);

    // Milestone 0 only.
    const cutoff = utcDay(controller.scheduledTime - RETENTION_DAYS * DAY_MS);
    const { meta } = await env.DB.prepare(
      "DELETE FROM probe_rows WHERE id IN (SELECT id FROM probe_rows WHERE day < ? LIMIT 5000)",
    )
      .bind(cutoff)
      .run();
    await env.DB.prepare("INSERT OR REPLACE INTO probe_cron (ran_at, deleted) VALUES (?, ?)")
      .bind(controller.scheduledTime, meta.changes)
      .run();
  },
} satisfies ExportedHandler;

import { DAY_MS, DAILY_REPLAY_BYTES } from "@retrace/shared";
import { db } from "./storage";

export type Usage = { name: "replays" | "database" | "today"; bytes: number; limit: number }[];

/** What is used of the free plan, for all sites together. */
export async function getUsage(now: number): Promise<Usage> {
  const [replays, today] = await db().batch<{ bytes: number | null }>([
    // CROSS JOIN makes SQLite start from the few sites, and find their visits by index.
    db().prepare(
      `SELECT SUM(s.replay_bytes) AS bytes FROM sites CROSS JOIN sessions s ON s.site_id = sites.id AND s.started_at >= ?`,
    ).bind(now - 30 * DAY_MS),
    db().prepare("SELECT replay_bytes AS bytes FROM usage_daily WHERE day = ?").bind(new Date(now).toISOString().slice(0, 10)),
  ]);
  return [
    { name: "replays", bytes: replays.results[0]?.bytes ?? 0, limit: 10_000_000_000 },
    { name: "database", bytes: today.meta.size_after, limit: 500_000_000 },
    { name: "today", bytes: today.results[0]?.bytes ?? 0, limit: DAILY_REPLAY_BYTES },
  ];
}

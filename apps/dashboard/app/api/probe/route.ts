import { adminOnly } from "../../../lib/access";
import { db } from "../../../lib/storage";

export const dynamic = "force-dynamic";

/** Same shape as the real analytics query: 30 days grouped by day, plus top pages. */
export const GET = adminOnly(async () => {
  const [days, pages, cron] = await db().batch([
    db().prepare(
      `SELECT day, COUNT(*) AS views, SUM(active_ms) AS active_ms FROM probe_rows
       WHERE day >= date('now', '-30 days') GROUP BY day ORDER BY day`,
    ),
    db().prepare(
      `SELECT path, COUNT(*) AS views FROM probe_rows
       WHERE day >= date('now', '-30 days') GROUP BY path ORDER BY views DESC LIMIT 20`,
    ),
    db().prepare("SELECT ran_at, deleted FROM probe_cron ORDER BY ran_at DESC LIMIT 1"),
  ]);
  return Response.json({
    days: days.results,
    pages: pages.results,
    lastCron: cron.results[0] ?? null,
  });
});

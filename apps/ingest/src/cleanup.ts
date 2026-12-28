import { env } from "cloudflare:workers";

/** Together with MAX_ROUNDS, this stays inside the 50 queries that one run may make on the free plan. */
const VISITS_PER_ROUND = 200;
const MAX_ROUNDS = 6;

// Written so that both use an index: the "+" rules out the one on sessions, which
// would read every anonymous count. The same visits are found by each statement
// of a round, because a round is one transaction and they are deleted last.
const OLD_SESSIONS = `
  SELECT id FROM sessions WHERE site_id IN (SELECT id FROM sites) AND started_at < ?1
  ORDER BY site_id, started_at, id LIMIT ${VISITS_PER_ROUND}`;
const OLD_COUNTS = `
  SELECT id FROM pageviews WHERE site_id IN (SELECT id FROM sites) AND local_day < ?1 AND +session_id IS NULL
  LIMIT ${VISITS_PER_ROUND}`;

/** Delete visits that began more than 12 months ago. What does not fit in one run is left for the next day. */
export async function cleanUp(now: number) {
  const cutoff = new Date(now);
  cutoff.setUTCFullYear(cutoff.getUTCFullYear() - 1);
  const before = cutoff.getTime();
  // A day later than UTC in some time zones, so leave one more.
  const beforeDay = new Date(before - 86_400_000).toISOString().slice(0, 10);

  let deleted = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const results = await env.DB.batch([
      env.DB.prepare(`DELETE FROM move_grids WHERE pageview_id IN
        (SELECT id FROM pageviews WHERE session_id IN (${OLD_SESSIONS}))`).bind(before),
      ...["clicks", "events", "pageviews"].map((table) =>
        env.DB.prepare(`DELETE FROM ${table} WHERE session_id IN (${OLD_SESSIONS})`).bind(before)),
      env.DB.prepare(`DELETE FROM pageviews WHERE id IN (${OLD_COUNTS}) RETURNING 1`).bind(beforeDay),
      env.DB.prepare(`DELETE FROM sessions WHERE id IN (${OLD_SESSIONS}) RETURNING 1`).bind(before),
    ]);
    const [counts, sessions] = results.slice(-2).map((result) => result.results.length);
    deleted += counts + sessions;
    if (counts < VISITS_PER_ROUND && sessions < VISITS_PER_ROUND) break;
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM usage_daily WHERE day < ?").bind(beforeDay),
    env.DB.prepare("DELETE FROM cleanups WHERE ran_at < ?").bind(before),
    env.DB.prepare("INSERT OR REPLACE INTO cleanups (ran_at, deleted) VALUES (?, ?)").bind(now, deleted),
  ]);
}

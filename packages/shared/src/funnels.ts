import { type Check, isObject, oneOf, shape, textUpTo } from "./check.ts";
import { isEventName } from "./events.ts";
import { isPathPattern, pathCondition } from "./paths.ts";

/** A page, with one `*` at most, or an event with where it came from. */
export type FunnelStep = { type: "page"; path: string } | { type: "event"; source: "code" | "click"; name: string };
export type FunnelInput = { name: string; steps: FunnelStep[] };

export const MIN_FUNNEL_STEPS = 2;
export const MAX_FUNNEL_STEPS = 8;

const parsePage = shape<Extract<FunnelStep, { type: "page" }>>({ type: oneOf("page"), path: isPathPattern });
const parseEventStep = shape<Extract<FunnelStep, { type: "event" }>>({ type: oneOf("event"), source: oneOf("code", "click"), name: isEventName });
const isName: Check<string> = textUpTo(100);

/** A funnel with its known fields only, or null if anything is wrong with it. */
export function parseFunnel(value: unknown): FunnelInput | null {
  if (!isObject(value) || !isName(value.name) || !Array.isArray(value.steps)) return null;
  if (value.steps.length < MIN_FUNNEL_STEPS || value.steps.length > MAX_FUNNEL_STEPS) return null;
  const steps = value.steps.map((step) => parsePage(step) ?? parseEventStep(step));
  return steps.every((step) => step !== null) ? { name: value.name, steps } : null;
}

type Sql = { sql: string; values: (string | number)[] };

/**
 * When each session reached each step, as SQL to put after WITH. `sessions` is a
 * condition on the sessions table. The last table is `reached`: a row for each
 * session that took the first step, with its `id`, `device`, `referrer_host`, and
 * the times `t1`, `t2` and so on, which are null from the step it did not get to.
 *
 * A step counts when it comes after the one before it, whatever else happened in
 * between. Taking the first chance each time never misses a later step.
 *
 * The database does the counting, because loading every session into a Worker
 * would take too much of its time.
 */
export function funnelSql(steps: FunnelStep[], sessions: Sql): Sql {
  const values = [...sessions.values];
  const tables = [`step0 AS MATERIALIZED (SELECT id, device, referrer_host FROM sessions WHERE ${sessions.sql})`];
  steps.forEach((step, i) => {
    const [table, column, condition] = step.type === "page"
      ? ["pageviews", "started_at", pathCondition("path", step.path)] as const
      : ["events", "ts", { sql: "source = ? AND name = ?", values: [step.source, step.name] }] as const;
    values.push(...condition.values);
    const before = `step${i}`;
    const first = `(SELECT MIN(${column}) FROM ${table} WHERE session_id = ${before}.id AND ${condition.sql}`;
    tables.push(`step${i + 1} AS MATERIALIZED (SELECT *, ${
      i === 0 ? `${first})` : `CASE WHEN t${i} IS NOT NULL THEN ${first} AND ${column} > ${before}.t${i}) END`
    } AS t${i + 1} FROM ${before}${i === 1 ? " WHERE t1 IS NOT NULL" : ""})`);
  });
  return { sql: `${tables.join(",\n")},\nreached AS (SELECT * FROM step${steps.length} WHERE t1 IS NOT NULL)`, values };
}

/** The condition for sessions that took a step, counted from 1, and not the next. */
export const stoppedAfter = (step: number) => `t${step} IS NOT NULL AND t${step + 1} IS NULL`;

export const FUNNEL_GROUPS = ["all", "device", "referrer"] as const;

/**
 * A row for each step, over all sessions and for each device and referrer: how
 * many sessions got there, and the median time it took them from the step before.
 */
export function funnelCountsSql(steps: FunnelStep[], sessions: Sql): Sql {
  const { sql, values } = funnelSql(steps, sessions);
  const took = steps.map((_, i) => `WHEN ${i + 1} THEN t${i + 1} - t${Math.max(1, i)}`).join(" ");
  return {
    sql: `WITH ${sql},
times AS (
  SELECT groups.value AS kind, CASE groups.value WHEN 'device' THEN device WHEN 'referrer' THEN referrer_host END AS name,
    numbers.value AS step, CASE numbers.value ${took} END AS took
  FROM reached CROSS JOIN json_each('${JSON.stringify(steps.map((_, i) => i + 1))}') AS numbers CROSS JOIN json_each('${JSON.stringify(FUNNEL_GROUPS)}') AS groups),
places AS (
  SELECT *, ROW_NUMBER() OVER (PARTITION BY kind, name, step ORDER BY took) AS place, COUNT(*) OVER (PARTITION BY kind, name, step) AS total
  FROM times WHERE took IS NOT NULL)
SELECT kind, name, step, MAX(total) AS sessions, AVG(took) FILTER (WHERE place IN ((total + 1) / 2, (total + 2) / 2)) AS medianMs
FROM places GROUP BY kind, name, step ORDER BY kind, name, step`,
    values,
  };
}

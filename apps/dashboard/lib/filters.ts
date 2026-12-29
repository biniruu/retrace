import { funnelSql, isPathPattern, momentsAround, pathCondition, stoppedAfter } from "@retrace/shared";
import { getFunnel, sessionsIn } from "./funnels";
import { oldestReplay } from "./retention";
import { type Range, readRange, Refusal } from "./refusal";

export type SessionFilter = Range & { conditions: string[]; values: (string | number)[] };

export const DEVICES = ["mobile", "tablet", "desktop"];
/** Shown for visits without a referrer. */
export const NO_REFERRER = "none";

/** Which sessions a request asks for: the site and dates, and every filter of the recordings list. */
export async function readFilter(params: URLSearchParams): Promise<SessionFilter> {
  const range = readRange(params);
  const { start, end } = momentsAround(range.from, range.to);
  // The index is on the time. The date is the exact limit, in the site's time zone.
  const conditions = ["site_id = ?", "started_at > ?", "started_at < ?", "local_day BETWEEN ? AND ?"];
  const values: (string | number)[] = [range.siteId, Math.max(start, oldestReplay()), end, range.from, range.to];
  const add = (sql: string, ...more: (string | number)[]) => {
    conditions.push(sql);
    values.push(...more);
  };
  /** Use a parameter if it is there, and refuse the request if `use` returns false. */
  const read = (name: string, use: (value: string) => boolean | void) => {
    const value = params.get(name);
    if (value && use(value) === false) throw new Refusal(400, "A filter is not valid", [name]);
  };

  read("path", (value) => {
    if (!isPathPattern(value)) return false;
    const { sql, values: more } = pathCondition("path", value);
    add(`EXISTS (SELECT 1 FROM pageviews WHERE session_id = sessions.id AND ${sql})`, ...more);
  });
  read("device", (value) => DEVICES.includes(value) && add("device = ?", value));
  read("country", (value) => /^[A-Z]{2}$/.test(value) && add("country = ?", value));
  read("referrer", (value) => {
    if (value.length > 255) return false;
    if (value === NO_REFERRER) add("referrer_host IS NULL");
    else add("referrer_host = ?", value);
  });
  const isSeconds = (value: string) => /^\d{1,6}$/.test(value);
  read("min", (value) => isSeconds(value) && add("active_ms >= ?", Number(value) * 1000));
  read("max", (value) => isSeconds(value) && add("active_ms <= ?", Number(value) * 1000));
  read("returning", (value) => ["0", "1"].includes(value) && add("is_returning = ?", Number(value)));
  for (const [name, column] of [["rage", "rage_count"], ["dead", "dead_count"], ["quick", "quick_back_count"]]) {
    read(name, (value) => value === "1" && add(`${column} > 0`));
  }
  // Those that got to a step of a funnel, and not to the next.
  const id = params.get("funnel");
  if (id) {
    const funnel = await getFunnel(range.siteId, id);
    const step = Number(params.get("stopped"));
    if (!funnel || !Number.isInteger(step) || step < 1 || step >= funnel.steps.length) throw new Refusal(400, "A filter is not valid", ["funnel", "stopped"]);
    const { sql, values: more } = funnelSql(funnel.steps, sessionsIn(range));
    add(`id IN (WITH ${sql} SELECT id FROM reached WHERE ${stoppedAfter(step)})`, ...more);
  }
  return { ...range, conditions, values };
}

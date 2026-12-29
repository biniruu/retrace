import { funnelCountsSql, FUNNEL_GROUPS, momentsAround, parseFunnel } from "@retrace/shared";
import type { Funnel, FunnelCounts, FunnelGroup } from "./funnel-types";
import { type Range, Refusal } from "./refusal";
import { db } from "./storage";
import { now } from "./now";

const MAX_FUNNELS = 100;
/** Devices or referrers shown, those with the most sessions first. */
const MAX_GROUPS = 10;

type Row = { id: string; name: string; steps: string };
const toFunnel = ({ steps, ...row }: Row): Funnel => ({ ...row, steps: JSON.parse(steps) });

export async function listFunnels(siteId: string): Promise<Funnel[]> {
  const { results } = await db().prepare("SELECT id, name, steps FROM funnels WHERE site_id = ? ORDER BY name, id").bind(siteId).all<Row>();
  return results.map(toFunnel);
}

export async function getFunnel(siteId: string, id: string): Promise<Funnel | null> {
  const row = await db().prepare("SELECT id, name, steps FROM funnels WHERE id = ? AND site_id = ?").bind(id, siteId).first<Row>();
  return row && toFunnel(row);
}

function readInput(body: Record<string, unknown>) {
  const funnel = parseFunnel(body);
  if (!funnel) throw new Refusal(400, "Give a name, and 2 to 8 steps that are each a page or an event", ["name", "steps"]);
  return [funnel.name, JSON.stringify(funnel.steps)] as const;
}

/** Add a funnel, and return its ID. */
export async function addFunnel(siteId: string, body: Record<string, unknown>): Promise<string> {
  const id = crypto.randomUUID().replaceAll("-", "");
  const { meta } = await db().prepare(
    `INSERT INTO funnels (id, site_id, name, steps, created_at) SELECT ?1, id, ?3, ?4, ?5 FROM sites
     WHERE id = ?2 AND (SELECT COUNT(*) FROM funnels WHERE site_id = ?2) < ${MAX_FUNNELS}`,
  ).bind(id, siteId, ...readInput(body), now()).run();
  if (meta.changes === 0) throw new Refusal(409, `There is no such site, or it has ${MAX_FUNNELS} funnels already`);
  return id;
}

const refuseMissing = ({ meta }: D1Result) => {
  if (meta.changes === 0) throw new Refusal(404, "There is no such funnel");
};

export const changeFunnel = async (id: string, body: Record<string, unknown>) =>
  refuseMissing(await db().prepare("UPDATE funnels SET name = ?, steps = ? WHERE id = ?").bind(...readInput(body), id).run());

export const deleteFunnel = async (id: string) => refuseMissing(await db().prepare("DELETE FROM funnels WHERE id = ?").bind(id).run());

/** The sessions of a site on these dates, as a condition. */
export function sessionsIn({ siteId, from, to }: Range) {
  const { start, end } = momentsAround(from, to);
  return { sql: "site_id = ? AND started_at > ? AND started_at < ? AND local_day BETWEEN ? AND ?", values: [siteId, start, end, from, to] };
}

/** How many sessions got to each step, in all and by device and referrer. */
export async function countFunnel({ steps }: Funnel, range: Range): Promise<FunnelCounts> {
  const { sql, values } = funnelCountsSql(steps, sessionsIn(range));
  const { results } = await db().prepare(sql).bind(...values)
    .all<{ kind: keyof FunnelCounts; name: string | null; step: number; sessions: number; medianMs: number }>();
  const counts = Object.fromEntries(FUNNEL_GROUPS.map((kind) => {
    const groups = new Map<string | null, FunnelGroup>();
    for (const row of results.filter((row) => row.kind === kind)) {
      if (!groups.has(row.name)) groups.set(row.name, { name: row.name, steps: steps.map(() => ({ sessions: 0, medianMs: null })) });
      groups.get(row.name)!.steps[row.step - 1] = { sessions: row.sessions, medianMs: row.medianMs };
    }
    return [kind, [...groups.values()].sort((a, b) => b.steps[0].sessions - a.steps[0].sessions).slice(0, MAX_GROUPS)];
  }));
  return counts as FunnelCounts;
}

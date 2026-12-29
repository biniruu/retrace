import { quickBacks } from "@retrace/shared";
import type { PageView, SessionDetails } from "../../lib/session-types.ts";

export type ReplayEvent = { type: number; timestamp: number; data: unknown };
/** A stretch of time without a recording. */
export type Gap = { from: number; to: number };
export type Part = { events: ReplayEvent[]; gaps: Gap[] };

export type MarkKind = "page" | "event" | "rage" | "dead" | "quick";
export type Mark = { kind: MarkKind; at: number; label: string };

export const FULL_SNAPSHOT = 2;
export const META = 4;
/** Shorter ones are only the time it takes to start recording. */
const SHORTEST_GAP_MS = 1500;

/**
 * Join the chunks of one page view, in order. `events` is null for a chunk that
 * could not be read. `end` is when the next page began, if there was one.
 */
export function joinChunks(view: Pick<PageView, "startedAt">, chunks: { seq: number; events: ReplayEvent[] | null }[], end = Infinity): Part {
  const events: ReplayEvent[] = [];
  const gaps: Gap[] = [];
  let expected = 0;
  let isMissing = false;
  for (const chunk of chunks) {
    if (chunk.seq !== expected || !chunk.events) isMissing = true;
    expected = chunk.seq + 1;
    let more = chunk.events ?? [];
    // Changes mean nothing before the first snapshot of the page they are for.
    if (events.length === 0 && more.length > 0) {
      const snapshot = more.findIndex(({ type }) => type === FULL_SNAPSHOT);
      if (snapshot < 0) isMissing = true;
      more = snapshot < 0 ? [] : more.slice(more[snapshot - 1]?.type === META ? snapshot - 1 : snapshot);
    }
    more = more.filter(({ timestamp }) => timestamp < end);
    if (more.length === 0) continue;
    if (isMissing) gaps.push({ from: events.at(-1)?.timestamp ?? view.startedAt, to: more[0].timestamp });
    isMissing = false;
    events.push(...more);
  }
  events.sort((a, b) => a.timestamp - b.timestamp);
  const last = events.at(-1)?.timestamp ?? view.startedAt;
  // How long the last page was open is not known.
  if ((isMissing || events.length === 0) && end - last >= SHORTEST_GAP_MS && end !== Infinity) gaps.push({ from: last, to: end });
  return { events, gaps };
}

/** What to show on the timeline and beside the player, in order of time. */
export function marksOf({ pageviews, clicks, events }: Pick<SessionDetails, "pageviews" | "clicks" | "events">): Mark[] {
  return [
    ...pageviews.map((view): Mark => ({ kind: "page", at: view.startedAt, label: view.path })),
    ...quickBacks(pageviews).map((view): Mark => ({ kind: "quick", at: view.startedAt, label: view.path })),
    ...clicks.filter((click) => click.isRage).map((click): Mark => ({ kind: "rage", at: click.ts, label: click.selector })),
    ...clicks.filter((click) => click.isDead).map((click): Mark => ({ kind: "dead", at: click.ts, label: click.selector })),
    ...events.map((event): Mark => ({ kind: "event", at: event.ts, label: event.props ? `${event.name} ${event.props}` : event.name })),
  ].sort((a, b) => a.at - b.at);
}

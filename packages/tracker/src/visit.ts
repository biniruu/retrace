import {
  cleanPath, type EventBatch, MAX_BATCH_EVENTS, type PageviewEvent, SEND_EVERY_MS, type Session, SESSION_IDLE_MS,
  type SiteConfig, sourceOf, type TrackerEvent,
} from "@retrace/shared";
import { measurePage, onInput } from "./activity.ts";
import { type NewEvent, watchClicks, watchMovement } from "./interactions.ts";
import { post } from "./post.ts";
import type { Recorder } from "./recorder.ts";
import { saveSession } from "./session.ts";
import { safely } from "./safely.ts";

/** File name of the built recorder, filled in by build.ts. */
declare const RECORDER_FILE: string;

/** Below the server's 64 KB, and below what a closing page may send. */
const BATCH_CHARS = 40_000;
/** Kept while the server cannot be reached; more than this is dropped. */
const MAX_WAITING = 300;

export type Place = { host: string; site: string; config: SiteConfig };

export type Visit = {
  /** Send an event with the next batch. */
  add(event: NewEvent): void;
  /** Link the session to a visitor ID, or to none. */
  identify(visitorId: string | null): void;
  readonly sessionId: string;
  /** Send nothing more. The promise resolves once nothing is on its way, and is missing if nothing is. */
  stop(): Promise<unknown> | null;
};

/**
 * Follow one page view, from now until it is stopped. `restart` is called when
 * the visitor returns after so long that a new session has to begin.
 */
export function startVisit(
  place: Place, { session, isNew }: { session: Session; isNew: boolean }, pageviewId: string, restart: () => void,
): Visit {
  const { host, site, config } = place;
  const listeners = new AbortController();
  const { signal } = listeners;
  const isStopped = () => signal.aborted;
  const page = measurePage(signal);
  const pageview = {
    type: "pageview", id: pageviewId, startedAt: Date.now(), path: cleanPath(location.href, config.allowedParams), isEntry: isNew,
    ...sourceOf(location.href, document.referrer),
  } as const;

  let waiting: TrackerEvent[] = [];
  /** What was new in the last batch, as text. */
  let sentTotals = "";
  let sentSamples = 0;
  const movement = watchMovement(signal);
  const onTheirWay = new Set<Promise<void>>();
  let recorder: Recorder | undefined;
  let recorderAsked = false;
  /** Something was held back because a batch was on its way. */
  let isDue = false;
  /** Whether this page still uses the tab's session. */
  let isOpen = true;

  /** What is new since the last batch. Each one repeats the page view, so any batch can stand alone. */
  function nextBatch(): EventBatch | null {
    const totals = page.totals();
    const totalsNow = JSON.stringify([totals, session.visitorId]);
    const cells = movement();
    const samples = cells.reduce((sum, value, i) => (i % 2 === 1 ? sum + value : sum), 0);
    if (waiting.length === 0 && totalsNow === sentTotals && samples === sentSamples) return null;
    const events: TrackerEvent[] = [{ ...pageview, ...totals } satisfies PageviewEvent];
    // The whole grid each time: the server keeps the fullest one.
    if (samples !== sentSamples) events.push({ type: "move", pageviewId: pageview.id, cells });
    sentTotals = totalsNow;
    sentSamples = samples;
    let chars = JSON.stringify(cells).length;
    while (waiting.length > 0 && events.length < MAX_BATCH_EVENTS) {
      chars += JSON.stringify(waiting[0]).length;
      if (chars > BATCH_CHARS && events.length > 2) break;
      events.push(waiting.shift()!);
    }
    return { site, viewport: window.innerWidth, session, events };
  }

  async function send(batch: EventBatch, isLast: boolean) {
    const outcome = await post(`${host}/v1/events`, JSON.stringify(batch), isStopped, isLast);
    if (outcome === "refused") stop();
    // The server accepts chunks only for a session that it knows.
    if (outcome === "accepted" && !recorderAsked && !isStopped()) {
      recorderAsked = true;
      safely(startRecorder)();
    }
  }

  /** `isLast` when the page may be closing: do not wait, and let the request outlive the page. */
  function flush(isLast = false) {
    if (isStopped()) return;
    saveSession(session, page.lastInput(), isOpen);
    // Otherwise one at a time.
    isDue = onTheirWay.size > 0 && !isLast;
    if (isDue) return;
    const batch = nextBatch();
    if (!batch) return;
    const sending = send(batch, isLast).catch(() => {}).finally(() => {
      onTheirWay.delete(sending);
      if ((isDue || waiting.length > 0) && !isLast) flush();
    });
    onTheirWay.add(sending);
  }

  async function startRecorder() {
    const module: typeof import("./recorder.ts") = await import(/* @vite-ignore */ `${host}/${RECORDER_FILE}`);
    if (isStopped()) return;
    recorder = module.startRecorder(`${host}/v1/replay/${site}/${session.id}/${pageview.id}`, session.startedAt, config);
  }

  function add(event: NewEvent) {
    if (!isStopped() && waiting.length < MAX_WAITING) waiting.push({ ...event, pageviewId: pageview.id });
  }

  function stop() {
    clearInterval(timer);
    listeners.abort();
    waiting = [];
    const recording = recorder?.stop();
    return onTheirWay.size > 0 || recording ? Promise.all([...onTheirWay, recording]) : null;
  }

  watchClicks(config.clickEvents, add, signal);
  onInput(safely(() => {
    if (Date.now() - page.lastInput() >= SESSION_IDLE_MS) restart();
    else page.input();
  }), signal);
  document.addEventListener("visibilitychange", safely(() => {
    if (document.visibilityState === "hidden") flush(true);
  }), { signal });
  window.addEventListener("pagehide", safely(() => {
    // From here on, the session is free for the next page of this tab.
    isOpen = false;
    flush(true);
  }), { signal });
  const timer = setInterval(safely(() => flush()), SEND_EVERY_MS);
  flush();

  function identify(visitorId: string | null) {
    if (session.visitorId === visitorId) return;
    session.visitorId = visitorId;
    flush();
  }

  return { add, identify, sessionId: session.id, stop };
}

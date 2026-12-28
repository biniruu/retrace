import {
  cleanPath, type EventBatch, MAX_BATCH_EVENTS, type PageviewEvent, SEND_EVERY_MS, type Session, SESSION_IDLE_MS,
  type SiteConfig, sourceOf, type TrackerEvent,
} from "@retrace/shared";
import { measurePage, onInput } from "./activity.ts";
import { post } from "./post.ts";
import type { Recorder } from "./recorder.ts";
import { newId, saveSession } from "./session.ts";
import { safely } from "./safely.ts";

/** File name of the built recorder, filled in by build.ts. */
declare const RECORDER_FILE: string;

/** Below the server's 64 KB, and below what a closing page may send. */
const BATCH_CHARS = 40_000;
/** Kept while the server cannot be reached; more than this is dropped. */
const MAX_WAITING = 300;

export type Place = { host: string; site: string; config: SiteConfig };

export type Visit = {
  /** Send nothing more. Resolves once nothing is on its way. */
  stop(): Promise<void>;
};

/**
 * Follow one page view, from now until it is stopped. `restart` is called when
 * the visitor returns after so long that a new session has to begin.
 */
export function startVisit(place: Place, session: Session, isEntry: boolean, restart: () => void): Visit {
  const { host, site, config } = place;
  const listeners = new AbortController();
  const { signal } = listeners;
  const isStopped = () => signal.aborted;
  const page = measurePage(signal);
  const pageview = {
    type: "pageview", id: newId(), startedAt: Date.now(), path: cleanPath(location.href, config.allowedParams), isEntry,
    ...sourceOf(location.href, document.referrer),
  } as const;

  let waiting: TrackerEvent[] = [];
  let sentTotals = "";
  const onTheirWay = new Set<Promise<void>>();
  let recorder: Recorder | undefined;
  /** Whether this page still uses the tab's session. */
  let isOpen = true;

  /** What is new since the last batch. Each one repeats the page view, so any batch can stand alone. */
  function nextBatch(): EventBatch | null {
    const totals = page.totals();
    const totalsNow = JSON.stringify(totals);
    if (waiting.length === 0 && totalsNow === sentTotals) return null;
    sentTotals = totalsNow;
    const events: TrackerEvent[] = [{ ...pageview, ...totals } satisfies PageviewEvent];
    let chars = 0;
    while (waiting.length > 0 && events.length < MAX_BATCH_EVENTS) {
      chars += JSON.stringify(waiting[0]).length;
      if (chars > BATCH_CHARS && events.length > 1) break;
      events.push(waiting.shift()!);
    }
    return { site, viewport: window.innerWidth, session, events };
  }

  async function send(batch: EventBatch, isLast: boolean) {
    const outcome = await post(`${host}/v1/events`, JSON.stringify(batch), isStopped, isLast);
    if (outcome === "refused") stop();
    // The server accepts chunks only for a session that it knows.
    if (outcome === "accepted" && !recorder && !isStopped()) await startRecorder();
  }

  /** `isLast` when the page may be closing: do not wait, and let the request outlive the page. */
  function flush(isLast = false) {
    if (isStopped()) return;
    saveSession(session, page.lastInput(), isOpen);
    // Otherwise one at a time.
    if (onTheirWay.size > 0 && !isLast) return;
    const batch = nextBatch();
    if (!batch) return;
    const sending = send(batch, isLast).catch(() => {}).finally(() => {
      onTheirWay.delete(sending);
      if (waiting.length > 0 && !isLast) flush();
    });
    onTheirWay.add(sending);
  }

  async function startRecorder() {
    const module: typeof import("./recorder.ts") = await import(/* @vite-ignore */ `${host}/${RECORDER_FILE}`);
    if (isStopped() || recorder) return;
    recorder = module.startRecorder(`${host}/v1/replay/${site}/${session.id}/${pageview.id}`, session.startedAt, config);
  }

  async function stop() {
    clearInterval(timer);
    listeners.abort();
    waiting = [];
    await Promise.all([...onTheirWay, recorder?.stop()]);
  }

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

  return { stop };
}

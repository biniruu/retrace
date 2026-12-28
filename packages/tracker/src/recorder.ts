import { record } from "@rrweb/record";
import {
  CHUNK_CHARS, type ChunkEncoding, RECORDING_IDLE_MS, RECORDING_MAX_MS, SEND_EVERY_MS, type SiteConfig,
} from "@retrace/shared";
import { onInput } from "./activity.ts";
import { post } from "./post.ts";
import { safely } from "./safely.ts";
import { stringifyEvent } from "./scrub.ts";

/** Browsers refuse larger bodies from a page that is closing. */
const LAST_BYTES = 60_000;

export type Recorder = {
  /** Record and send nothing more. The promise resolves once nothing is on its way, and is missing if nothing is. */
  stop(): Promise<unknown> | null;
};

// Text the visitor types straight into the page, and a textarea's first text.
const ALWAYS_MASKED = ["textarea", "[contenteditable]:not([contenteditable='false' i])"];

/**
 * One selector for all of them, or an error if any is not valid. rrweb ignores a
 * broken one, which would leave everything it covers readable. An unclosed
 * quote or bracket is no error by itself but swallows what follows, so the last
 * part has to be found.
 */
function joinSelectors(selectors: string[]): string {
  const joined = [...selectors, "retrace-check"].join(", ");
  for (const selector of selectors) document.querySelector(selector);
  if (!document.createElement("retrace-check").matches(joined)) throw new Error("A masking selector is not closed");
  return joined;
}

/** Record the page and send it in chunks to `address`, which is everything before the chunk number. */
export function startRecorder(address: string, sessionStartedAt: number, config: SiteConfig): Recorder {
  const maskTextSelector = joinSelectors([...ALWAYS_MASKED, ...config.maskSelectors]);
  const blockSelector = joinSelectors(config.blockSelectors);
  const listeners = new AbortController();
  const { signal } = listeners;
  const isStopped = () => signal.aborted;
  let events: string[] = [];
  let chars = 0;
  let seq = 0;
  let lastInput = Date.now();
  /** Ends the current recording. Missing while paused. */
  let endRecording: (() => void) | undefined;
  const onTheirWay = new Set<Promise<void>>();

  const chunkUrl = (encoding: ChunkEncoding) => `${address}/${seq}?enc=${encoding}`;

  /** Take everything recorded since the last chunk. */
  function take(): Blob | null {
    if (events.length === 0) return null;
    const chunk = new Blob([`[${events.join(",")}]`], { type: "text/plain" });
    events = [];
    chars = 0;
    return chunk;
  }

  /** `isLast` when the page may be closing, which leaves no time to compress. */
  async function send(chunk: Blob, isLast = false) {
    // The number is taken before compressing, so chunks stay in order.
    const url = chunkUrl(isLast ? "json" : "gz");
    seq++;
    const body = isLast ? chunk : await new Response(chunk.stream().pipeThrough(new CompressionStream("gzip"))).blob();
    // Not `sendBeacon`: a page that is only hidden, and not closed, can try again.
    const outcome = await post(url, body, isStopped, isLast);
    // The session is unknown, or a cap is reached.
    if (outcome === "refused") stop();
    // What follows a lost chunk makes no sense without a new start.
    if (outcome === "failed" && endRecording && !isStopped()) record.takeFullSnapshot();
  }

  function track(sending: Promise<void>) {
    const done = sending.catch(() => {}).finally(() => onTheirWay.delete(done));
    onTheirWay.add(done);
  }

  function flush() {
    const chunk = take();
    if (chunk) track(send(chunk));
  }

  function flushNow() {
    const chunk = take();
    if (chunk) track(send(chunk, chunk.size < LAST_BYTES));
  }

  function beginRecording() {
    endRecording = record({
      emit: safely((event: unknown) => {
        if (isStopped()) return;
        const json = stringifyEvent(event, config.allowedParams);
        events.push(json);
        chars += json.length;
        if (chars >= CHUNK_CHARS) flush();
      }),
      // `maskAllInputs` leaves hidden and file inputs readable. Naming the tags
      // instead covers every type.
      maskInputOptions: { input: true, textarea: true, select: true } as object,
      maskTextClass: "rr-mask",
      maskTextSelector,
      blockClass: "rr-block",
      blockSelector,
      recordCanvas: false,
      recordCrossOriginIframes: false,
      collectFonts: false,
      sampling: { mousemove: 50, scroll: 150, input: "last" },
      // Swallow errors from the page's own functions that rrweb wraps.
      errorHandler: () => true,
    });
  }

  function pause() {
    flush();
    endRecording?.();
    endRecording = undefined;
  }

  function stop() {
    listeners.abort();
    clearInterval(timer);
    clearTimeout(limit);
    endRecording?.();
    endRecording = undefined;
    events = [];
    return onTheirWay.size > 0 ? Promise.all(onTheirWay) : null;
  }

  const timer = setInterval(safely(() => {
    if (Date.now() - lastInput >= RECORDING_IDLE_MS) pause();
    else flush();
  }), SEND_EVERY_MS);
  const limit = setTimeout(safely(() => {
    pause();
    stop();
  }), Math.max(0, sessionStartedAt + RECORDING_MAX_MS - Date.now()));
  onInput(safely(() => {
    lastInput = Date.now();
    // Starts with a new full snapshot.
    if (!endRecording) beginRecording();
  }), signal);
  document.addEventListener("visibilitychange", safely(() => {
    if (document.visibilityState === "hidden") flushNow();
  }), { signal });
  window.addEventListener("pagehide", safely(flushNow), { signal });
  // The first snapshot reads the whole page, so it waits until the browser has
  // nothing better to do. Safari cannot say when that is.
  const whenIdle = window.requestIdleCallback ?? ((run: () => void) => setTimeout(run, 200));
  if (Date.now() - sessionStartedAt < RECORDING_MAX_MS) {
    whenIdle(safely(() => { if (!isStopped() && !endRecording) beginRecording(); }), { timeout: 1000 });
  }

  return { stop };
}

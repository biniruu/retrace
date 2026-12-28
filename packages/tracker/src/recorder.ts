import { record } from "@rrweb/record";
import type { ChunkEncoding } from "@retrace/shared";
import { stringifyEvent } from "./scrub.ts";

const SEND_EVERY_MS = 10_000;
/** Raw size at which a chunk is sent early, to keep stored chunks small. */
const CHUNK_BYTES = 200_000;
/** Browsers refuse larger bodies from a page that is closing. */
const BEACON_BYTES = 60_000;

/** Record the page and send it in chunks to `address`, which is everything before the chunk number. */
export function startRecorder(address: string) {
  let events: string[] = [];
  let length = 0;
  let seq = 0;

  const chunkUrl = (encoding: ChunkEncoding) => `${address}/${seq}?enc=${encoding}`;

  /** Take everything recorded since the last chunk. */
  function take(): Blob | null {
    if (events.length === 0) return null;
    const chunk = new Blob([`[${events.join(",")}]`], { type: "text/plain" });
    events = [];
    length = 0;
    return chunk;
  }

  async function send(chunk: Blob) {
    // The number is taken before compressing, so chunks stay in order.
    const url = chunkUrl("gz");
    seq++;
    const res = await fetch(url, {
      method: "POST",
      body: await new Response(chunk.stream().pipeThrough(new CompressionStream("gzip"))).blob(),
      // A type that needs no CORS preflight.
      headers: { "content-type": "text/plain" },
      credentials: "omit",
      referrerPolicy: "strict-origin",
    });
    // The server has refused: the session is unknown or a cap is reached.
    if (res.status >= 400 && res.status < 500) stop();
  }

  function flush() {
    const chunk = take();
    if (chunk) send(chunk).catch(() => {});
  }

  /** The page may be closing, which leaves no time to compress. */
  function flushNow() {
    const chunk = take();
    if (!chunk) return;
    if (chunk.size < BEACON_BYTES && navigator.sendBeacon(chunkUrl("json"), chunk)) seq++;
    else send(chunk).catch(() => {});
  }

  const onHide = () => {
    if (document.visibilityState === "hidden") flushNow();
  };

  const stopRecording = record({
    emit(event) {
      const json = stringifyEvent(event);
      events.push(json);
      length += json.length;
      if (length >= CHUNK_BYTES) flush();
    },
    // `maskAllInputs` leaves hidden and file inputs readable. Naming the tags
    // instead covers every type.
    maskInputOptions: { input: true, textarea: true, select: true } as object,
    maskTextClass: "rr-mask",
    // Text the visitor types straight into the page, and a textarea's first text.
    maskTextSelector: "textarea, [contenteditable]:not([contenteditable='false' i])",
    blockClass: "rr-block",
    recordCanvas: false,
    recordCrossOriginIframes: false,
    collectFonts: false,
    sampling: { mousemove: 50, scroll: 150, input: "last" },
    // Swallow errors from the page's own functions that rrweb wraps.
    errorHandler: () => true,
  });
  const timer = setInterval(flush, SEND_EVERY_MS);
  document.addEventListener("visibilitychange", onHide);
  window.addEventListener("pagehide", flushNow);

  function stop() {
    stopRecording?.();
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onHide);
    window.removeEventListener("pagehide", flushNow);
    events = [];
  }
}

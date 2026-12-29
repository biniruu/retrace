/** Waits before the second, third and fourth try. */
const RETRY_MS = [1000, 4000, 15_000];

/**
 * Requests up to this size may finish after the page has closed. Browsers allow
 * 64 KB for all of them together, which has to leave room for the last ones.
 */
const SMALL_BYTES = 20_000;

/** `refused` is a 4xx: trying again cannot help. `failed` is anything else that went wrong, three retries later. */
export type Outcome = "accepted" | "refused" | "failed";

/** Resolves after `ms`, or at once when stopped. */
const pause = (ms: number, stopped?: AbortSignal) => new Promise<void>((resolve) => {
  if (stopped?.aborted) return resolve();
  setTimeout(resolve, ms);
  stopped?.addEventListener("abort", () => resolve(), { once: true });
});

/**
 * Send a body. After `stopped`, it is not tried again, and a pause before the
 * next try ends: a deletion waits for this. `isLast` when the page may be
 * closing, so that a larger one may also finish after that.
 */
export async function post(url: string, body: BodyInit, stopped?: AbortSignal, isLast = false): Promise<Outcome> {
  const keepalive = isLast || (body instanceof Blob ? body.size : String(body).length) < SMALL_BYTES;
  for (let attempt = 0; ; attempt++) {
    const status = await fetch(url, {
      method: "POST",
      body,
      // A type that needs no CORS preflight.
      headers: { "content-type": "text/plain" },
      keepalive,
      credentials: "omit",
      // Even where the page's own policy would send its full address.
      referrerPolicy: "strict-origin",
    }).then((res) => res.status, () => 0);
    if (status >= 200 && status < 300) return "accepted";
    if (status >= 400 && status < 500) return "refused";
    if (attempt === RETRY_MS.length) return "failed";
    await pause(RETRY_MS[attempt], stopped);
    if (stopped?.aborted) return "failed";
  }
}

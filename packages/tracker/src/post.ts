/** Waits before the second, third and fourth try. */
const RETRY_MS = [1000, 4000, 15_000];

/** `refused` is a 4xx: trying again cannot help. `failed` is anything else that went wrong, three retries later. */
export type Outcome = "accepted" | "refused" | "failed";

/** Send a body. `keepalive` lets it finish after the page has closed; browsers then limit it to 64 KB. */
export async function post(url: string, body: BodyInit, isStopped: () => boolean, keepalive = false): Promise<Outcome> {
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
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS[attempt]));
    if (isStopped()) return "failed";
  }
}

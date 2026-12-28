import { randomBytes } from "node:crypto";
import { eventsOf, makeBatch, newId } from "./harness.ts";

// Sends generated traffic to the deployed ingest Worker. CPU time is then read
// from Cloudflare's own request logs. Kept small for the free plan: 100 visits
// with about 30 rows each, and 200 chunks of 15 KB.
//
// Use a site made for this, and delete its visits afterwards.

const { RETRACE_INGEST_URL: base, RETRACE_SITE_KEY: site, RETRACE_SITE_ORIGIN: origin } = process.env;
if (!base || !site || !origin) throw new Error("Set RETRACE_INGEST_URL, RETRACE_SITE_KEY and RETRACE_SITE_ORIGIN");

const VISITS = 100;
const CONCURRENCY = 5;
const statuses: Record<string, number> = {};

async function send(name: string, path: string, body?: BodyInit) {
  const res = await fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : "POST", body, headers: { "content-type": "text/plain", origin: origin! },
  });
  await res.arrayBuffer();
  statuses[`${name}: ${res.status}`] = (statuses[`${name}: ${res.status}`] ?? 0) + 1;
}

let next = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (next < VISITS) {
    next++;
    const batch = { ...makeBatch(), site };
    const [pageview] = batch.events;
    const { click, custom, move } = eventsOf(pageview.id);
    const others = Array.from({ length: 28 }, (_, i) => ({ ...(i % 2 ? click : custom), id: newId() }));
    await send("config", `/v1/config/${site}`);
    await send("events", "/v1/events", JSON.stringify({ ...batch, events: [pageview, move, ...others] }));
    for (const seq of [0, 1]) {
      await send("replay", `/v1/replay/${site}/${batch.session.id}/${pageview.id}/${seq}?enc=gz`, randomBytes(15_000));
    }
  }
}));
console.table(statuses);

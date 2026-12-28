import { randomBytes } from "node:crypto";
import { makeRows } from "./harness.ts";

// Sends generated traffic to the deployed ingest Worker. CPU time is then read
// from Cloudflare's own request logs. Kept small for the free plan: at most
// 6,000 rows (D1 also counts index writes) and 20 stored objects.

const [base, token] = [process.env.RETRACE_INGEST_URL, process.env.PROBE_TOKEN];
if (!base || !token) throw new Error("Set RETRACE_INGEST_URL and PROBE_TOKEN");

const REQUESTS = 200;
const CONCURRENCY = 5;
const chunk = randomBytes(200_000);

async function run(name: string, path: (i: number) => string, body: () => BodyInit) {
  let next = 0;
  const statuses: Record<number, number> = {};
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < REQUESTS) {
        const i = next++;
        const res = await fetch(`${base}/probe/${path(i)}`, {
          method: "POST", body: body(), headers: { "x-probe-token": token! },
        });
        await res.arrayBuffer();
        statuses[res.status] = (statuses[res.status] ?? 0) + 1;
      }
    }),
  );
  console.log(name, statuses);
}

await run("events", () => "events", () => JSON.stringify(makeRows(30)));
await run("chunks", (i) => `chunk/measure-${i % 20}`, () => chunk);

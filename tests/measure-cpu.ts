import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { DASHBOARD, INGEST, makeRows, postProbeEvents, postProbe, startPlatform } from "./harness.ts";

// Local upper bounds for Worker CPU per request. Neither is Cloudflare's billed
// figure, but both sit above the Worker's own CPU time on this machine:
//   mean CPU: all CPU used by workerd, including its D1 and R2 simulators
//   p99 wall: round trip as seen by the client; CPU time cannot exceed it

const WARMUP = 200;
const REQUESTS = 1000;
const YEAR_OF_ROWS = 48_000; // 1,000 visits a month, 4 pages each

/** CPU milliseconds used so far by the workerd processes in a process group. */
function workerdCpuMs(group: number): number {
  const lines = execFileSync("ps", ["-A", "-o", "pgid=,time=,comm="], { encoding: "utf8" });
  let total = 0;
  let found = false;
  for (const line of lines.split("\n")) {
    const match = line.match(/^\s*(\d+)\s+([\d:.]+)\s+(.*)$/);
    if (!match || Number(match[1]) !== group || !match[3].endsWith("workerd")) continue;
    found = true;
    total += match[2].split(":").reduce((sum, part) => sum * 60 + Number(part), 0) * 1000;
  }
  if (!found) throw new Error("workerd process not found");
  return total;
}

const platform = await startPlatform();
try {
  for (let i = 0; i < YEAR_OF_ROWS; i += 400) {
    const res = await postProbeEvents(makeRows(400, (n) => (i + n) % 365));
    if (res.status !== 204) throw new Error(`seeding failed: ${res.status}`);
  }
  const headers = { "cf-access-jwt-assertion": await platform.token({ expires: "1h" }) };
  const chunk = randomBytes(200_000);
  
  const scenarios: ["ingest" | "dashboard", string, (i: number) => Promise<Response>][] = [
    ["ingest", "health (overhead only)", () => fetch(`${INGEST}/health`)],
    ["ingest", "events, 30 rows", () => postProbeEvents(makeRows(30, () => 200))],
    ["ingest", "replay chunk, 200 KB", (i) => postProbe(`chunk/measure-${i % 20}`, chunk)],
    ["dashboard", "static shell", () => fetch(DASHBOARD)],
    ["dashboard", "API refused, no token", () => fetch(`${DASHBOARD}/api/probe`)],
    ["dashboard", "API, 30-day query", () => fetch(`${DASHBOARD}/api/probe`, { headers })],
    ["dashboard", "API, stream 200 KB", () => fetch(`${DASHBOARD}/api/object?key=measure-0`, { headers })],
    ["dashboard", "server-rendered page", () => fetch(`${DASHBOARD}/ssr`)],
  ];

  const results = [];
  for (const [app, name, send] of scenarios) {
    const expected = name.includes("refused") ? 401 : app === "ingest" && !name.includes("health") ? 204 : 200;
    const once = async (i: number) => {
      const start = performance.now();
      const res = await send(i);
      await res.arrayBuffer();
      if (res.status !== expected) throw new Error(`${name}: ${res.status}`);
      return performance.now() - start;
    };
    for (let i = 0; i < WARMUP; i++) await once(i);

    const before = workerdCpuMs(platform.pids[app]);
    const wall: number[] = [];
    for (let i = 0; i < REQUESTS; i++) wall.push(await once(i));
    const cpu = workerdCpuMs(platform.pids[app]) - before;

    wall.sort((a, b) => a - b);
    results.push({
      worker: app,
      request: name,
      "mean CPU ms": +(cpu / REQUESTS).toFixed(2),
      "p50 wall ms": +wall[REQUESTS / 2].toFixed(2),
      "p99 wall ms": +wall[REQUESTS * 0.99].toFixed(2),
    });
  }
  console.table(results);
} finally {
  await platform.stop();
}

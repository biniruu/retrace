import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  DASHBOARD, eventsOf, execute, INGEST, makeBatch, newId, postBatch, postChunk, query, startPlatform,
} from "./harness.ts";

// Local upper bounds for Worker CPU per request. Neither is Cloudflare's billed
// figure, but both sit above the Worker's own CPU time on this machine:
//   mean CPU: all CPU used by workerd, including its D1 and R2 simulators
//   p99 wall: round trip as seen by the client; CPU time cannot exceed it

const WARMUP = 100;
const REQUESTS = 500;
const YEAR_OF_SESSIONS = 12_000; // 1,000 visits a month, 4 pages each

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

/** Add a year of visits to the sample site, directly in the database. */
function seedYear() {
  const numbers = (count: number) => `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${count - 1})`;
  const time = (i: string) => `(${Date.now()} - (${i} * 86400000 / ${YEAR_OF_SESSIONS} * 365))`;
  execute(`INSERT INTO sessions (id, site_id, started_at, last_seen_at, local_day, entry_path, exit_path, pageview_count, active_ms)
    ${numbers(YEAR_OF_SESSIONS)} SELECT printf('%032x', i), 'sample', ${time("i")}, ${time("i")},
      date(${time("i")} / 1000, 'unixepoch'), '/', '/about', 4, 60000 FROM n`);
  execute(`INSERT INTO pageviews (id, site_id, session_id, path, started_at, local_day)
    ${numbers(YEAR_OF_SESSIONS * 4)} SELECT printf('%032x', i), 'sample', printf('%032x', i / 4), '/page-' || (i % 4),
      ${time("(i / 4)")}, date(${time("(i / 4)")} / 1000, 'unixepoch') FROM n`);
}

const platform = await startPlatform();
try {
  seedYear();
  const headers = { "cf-access-jwt-assertion": await platform.token({ expires: "1h" }) };
  const chunk = randomBytes(20_000);
  const visit = makeBatch();
  await postBatch(visit);
  const { id } = visit.session;
  const pageview = visit.events[0].id;
  await postChunk(`${id}/${pageview}/0?enc=gz`, chunk);

  /** The largest batch that the server accepts. */
  const fullBatch = () => {
    const batch = makeBatch();
    const [first] = batch.events;
    const { click, custom, move } = eventsOf(first.id);
    const others = Array.from({ length: 28 }, (_, i) => ({ ...(i % 2 ? click : custom), id: newId() }));
    return postBatch({ ...batch, events: [first, move, ...others] });
  };

  const scenarios: ["ingest" | "dashboard", string, number, (i: number) => Promise<Response>][] = [
    ["ingest", "health (overhead only)", 200, () => fetch(`${INGEST}/health`)],
    ["ingest", "config", 200, () => fetch(`${INGEST}/v1/config/sample-site`)],
    ["ingest", "events, one page view", 204, () => postBatch(makeBatch())],
    ["ingest", "events, 30 of all types", 204, fullBatch],
    ["ingest", "replay chunk, 20 KB", 204, (i) => postChunk(`${id}/${pageview}/${i % 20}?enc=gz`, chunk)],
    ["dashboard", "static shell", 200, () => fetch(DASHBOARD)],
    ["dashboard", "API refused, no token", 401, () => fetch(`${DASHBOARD}/api/sessions`)],
    ["dashboard", "API, list of sessions", 200, () => fetch(`${DASHBOARD}/api/sessions`, { headers })],
    ["dashboard", "API, one session", 200, () => fetch(`${DASHBOARD}/api/sessions/${id}`, { headers })],
    ["dashboard", "API, one chunk", 200, () => fetch(`${DASHBOARD}/api/sessions/${id}/chunks/${pageview}/0`, { headers })],
  ];

  const results = [];
  for (const [app, name, expected, send] of scenarios) {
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
  console.log("sessions stored:", query("SELECT COUNT(*) AS count FROM sessions")[0].count);
} finally {
  await platform.stop();
}

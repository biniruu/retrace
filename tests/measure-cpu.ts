import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  DASHBOARD, eventsOf, execute, INGEST, makeBatch, newId, postBatch, postChunk, query, startPlatform,
} from "./harness.ts";

// Local upper bounds for Worker CPU per request. Neither is Cloudflare's billed
// figure, but both sit above the Worker's own CPU time on this machine:
//   mean CPU: all CPU used by workerd, including its D1 and R2 simulators, in
//             steps of 5 ms, because it is reported in whole seconds
//   p99 wall: round trip as seen by the client; CPU time cannot exceed it

const WARMUP = 50;
const REQUESTS = 200;
/** The target in SPEC section 11, for a 30-day range. */
const MAX_ANSWER_MS = 500;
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

/** Add a year of visits to the sample site, directly in the database: 4 pages, 8 clicks and 2 events each. */
function seedYear() {
  const numbers = (count: number) => `WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < ${count - 1})`;
  const now = Date.now();
  const time = (i: string) => `(${now} - (${i} * 86400000 / ${YEAR_OF_SESSIONS} * 365))`;
  const day = (i: string) => `date(${time(i)} / 1000, 'unixepoch')`;
  const oneOf = (values: string[], i: string) => `json_extract('${JSON.stringify(values)}', '$[' || (${i} % ${values.length}) || ']')`;
  const device = (i: string) => oneOf(["desktop", "mobile", "desktop", "tablet"], i);
  const insert = (table: string, count: number, columns: Record<string, string>) =>
    execute(`INSERT INTO ${table} (${Object.keys(columns).join(", ")}) ${numbers(count)} SELECT ${Object.values(columns).join(", ")} FROM n`);
  const id = (i: string) => `printf('%032x', ${i})`;
  insert("sessions", YEAR_OF_SESSIONS, {
    id: id("i"), site_id: "'sample'", started_at: time("i"), last_seen_at: `${time("i")} + 60000`, local_day: day("i"), entry_path: "'/page-0'", exit_path: "'/page-3'",
    visitor_id: id("i / 2"), is_returning: "i % 2", referrer_host: "'site-' || (i % 40) || '.example'", country: oneOf(["NL", "DE", "US", "GB", "FR"], "i"),
    device: device("i"), browser: oneOf(["Chrome", "Safari", "Firefox"], "i"), pageview_count: "4", active_ms: "i % 300 * 1000", replay_chunks: "1",
  });
  insert("pageviews", YEAR_OF_SESSIONS * 4, {
    id: id("i"), site_id: "'sample'", session_id: id("i / 4"), path: "'/page-' || (i % 4)", started_at: `${time("(i / 4)")} + i % 4 * 10000`, local_day: day("(i / 4)"),
    is_entry: "i % 4 = 0", device: device("(i / 4)"), max_scroll_pct: "i % 101", doc_w: "1280", doc_h: "3000", view_h: "720", has_snapshot: "1",
  });
  insert("clicks", YEAR_OF_SESSIONS * 8, {
    id: id("i"), site_id: "'sample'", session_id: id("i / 8"), pageview_id: id("i / 2"), path: "'/page-' || (i / 2 % 4)", ts: `${time("(i / 8)")} + i % 8 * 5000`,
    device: device("(i / 8)"), selector: "'#element-' || (i % 200)", rel_x: "i % 100", rel_y: "i % 90", page_x_pct: "50", page_y: "i % 3000",
  });
  const cells = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [i * 7, (i % 9) + 1]));
  insert("move_grids", YEAR_OF_SESSIONS * 4, {
    pageview_id: id("i"), site_id: "'sample'", path: "'/page-' || (i % 4)", device: device("(i / 4)"), local_day: day("(i / 4)"),
    cells: `'${JSON.stringify(cells)}'`, samples: "1500",
  });
  insert("events", YEAR_OF_SESSIONS * 2, {
    id: id("i"), site_id: "'sample'", session_id: id("i / 2"), pageview_id: id("i * 2"), ts: `${time("(i / 2)")} + 15000 + i % 2 * 1000`, local_day: day("(i / 2)"),
    name: "'event-' || (i % 20)", source: "'code'",
  });
  execute("INSERT INTO funnels VALUES (?, 'sample', 'Funnel', ?, 1)", FUNNEL, JSON.stringify([
    { type: "page", path: "/page-0" }, { type: "page", path: "/page-*" }, { type: "event", source: "code", name: "event-1" }, { type: "page", path: "/page-3" },
  ]));
}

const FUNNEL = "f".repeat(32);
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
/** What each page of the dashboard asks for, by the number of days. */
const pagesOf = (days: number): [string, string][] => {
  const range = `site=sample&from=${daysAgo(days - 1)}&to=${daysAgo(0)}`;
  const heatmap = `heatmap?${range}&path=/page-1&device=desktop&view=`;
  return [
    ["overview", `stats?${range}`], ["recordings", `sessions?${range}`],
    ["recordings that left a funnel", `sessions?${range}&funnel=${FUNNEL}&stopped=2`],
    ["heatmap, list of pages", `heatmap/pages?${range}`], ["heatmap, clicks", `${heatmap}clicks`], ["heatmap, movement", `${heatmap}moves`],
    ["heatmap, scroll", `${heatmap}scroll`], ["events", `events?${range}`], ["funnel", `funnels/${FUNNEL}?${range}`],
  ];
};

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

  type Scenario = ["ingest" | "dashboard", string, number, (i: number) => Promise<Response>];
  const scenarios: Scenario[] = [
    ["ingest", "health (overhead only)", 200, () => fetch(`${INGEST}/health`)],
    ["ingest", "config", 200, () => fetch(`${INGEST}/v1/config/sample-site`)],
    ["ingest", "events, one page view", 204, () => postBatch(makeBatch())],
    ["ingest", "events, 30 of all types", 204, fullBatch],
    ["ingest", "replay chunk, 20 KB", 204, (i) => postChunk(`${id}/${pageview}/${i % 20}?enc=gz`, chunk)],
    ["dashboard", "static shell", 200, () => fetch(DASHBOARD)],
    ["dashboard", "API refused, no token", 401, () => fetch(`${DASHBOARD}/api/sessions`)],
    ...[30, 365].flatMap((days) => pagesOf(days).map(([name, path]): Scenario =>
      ["dashboard", `API, ${days} days: ${name}`, 200, () => fetch(`${DASHBOARD}/api/${path}`, { headers })])),
    ["dashboard", "API, sites", 200, () => fetch(`${DASHBOARD}/api/sites`, { headers })],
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
      "p50 wall ms": +wall[Math.floor(REQUESTS / 2)].toFixed(2),
      "p99 wall ms": +wall[Math.floor(REQUESTS * 0.99)].toFixed(2),
    });
  }
  console.table(results);
  const slow = results.filter((result) => result.request.includes("30 days") && result["p99 wall ms"] > MAX_ANSWER_MS);
  if (slow.length > 0) throw new Error(`Slower than ${MAX_ANSWER_MS} ms: ${slow.map((result) => result.request).join(", ")}`);
  console.log("sessions stored:", query("SELECT COUNT(*) AS count FROM sessions")[0].count);
} finally {
  await platform.stop();
}

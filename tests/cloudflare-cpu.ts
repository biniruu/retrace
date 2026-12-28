import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Reads CPU time per request from Cloudflare's request logs, grouped by route.
// Usage: node tests/cloudflare-cpu.ts <worker> [minutes]

const [worker, minutes = "60"] = process.argv.slice(2);
if (!worker) throw new Error("Usage: node tests/cloudflare-cpu.ts <worker> [minutes]");

type Event = {
  $workers?: {
    cpuTimeMs?: number;
    outcome?: string;
    event?: { path?: string; request?: { method?: string }; response?: { status?: number } };
  };
  $metadata: { id: string };
};

const to = Date.now();
const from = to - Number(minutes) * 60_000;
const PAGE = 1000;

function page(offset?: string): Event[] {
  const body = {
    queryId: "adhoc",
    view: "events",
    limit: PAGE,
    timeframe: { from, to },
    parameters: {
      filters: [
        { key: "$metadata.service", operation: "eq", type: "string", value: worker },
        { key: "$workers.cpuTimeMs", operation: "exists", type: "number" },
      ],
    },
    ...(offset && { offset, offsetDirection: "next" }),
  };
  const out = execFileSync(
    "pnpm", ["--silent", "exec", "cf", "-q", "o11y", "telemetry", "query", "--body", JSON.stringify(body)],
    { cwd: fileURLToPath(new URL("../apps/ingest", import.meta.url)), encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] },
  );
  const json = JSON.parse(out.slice(out.indexOf("{")));
  return (json.result ?? json).events?.events ?? [];
}

const groups = new Map<string, number[]>();
const outcomes: Record<string, number> = {};
const seen = new Set<string>();
for (let batch = page(); batch.length > 0; ) {
  for (const { $workers: w, $metadata } of batch) {
    if (w?.cpuTimeMs === undefined || seen.has($metadata.id)) continue;
    seen.add($metadata.id);
    const path = (w.event?.path ?? "(cron)").replace(/\/[0-9a-f]{32}(?=\/|$)/g, "/:id").replace(/\/\d+$/, "/:seq");
    const key = `${w.event?.request?.method ?? ""} ${path} ${w.event?.response?.status ?? ""}`.trim();
    groups.set(key, [...(groups.get(key) ?? []), w.cpuTimeMs]);
    outcomes[w.outcome ?? "unknown"] = (outcomes[w.outcome ?? "unknown"] ?? 0) + 1;
  }
  batch = batch.length === PAGE ? page(batch.at(-1)!.$metadata.id) : [];
}

console.table(
  [...groups].map(([route, cpu]) => {
    cpu.sort((a, b) => a - b);
    const at = (q: number) => cpu[Math.min(cpu.length - 1, Math.floor(cpu.length * q))];
    return { route, requests: cpu.length, p50: at(0.5), p90: at(0.9), p99: at(0.99), max: cpu.at(-1), "over 10 ms": cpu.filter((c) => c > 10).length };
  }),
);
console.log("outcomes", outcomes);

// `pnpm demo`: the public demo on this computer, with its own storage.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { demoData } from "../demo/data.ts";
import { seedDemo } from "./demo-seed.ts";
import { assertPortsFree, DASHBOARD, DEMO_STATE, demoEnv, startApp, stopApps, waitFor } from "./local.ts";

await assertPortsFree([Number(new URL(DASHBOARD).port)]);

// Seeding takes a while, so only when the data has changed.
const mark = `${DEMO_STATE}/seeded`;
const version = createHash("sha256").update(JSON.stringify(demoData())).digest("hex");
if (!existsSync(mark) || readFileSync(mark, "utf8") !== version) {
  console.log("Adding the demo's data. This takes about a minute.");
  await seedDemo(false);
  writeFileSync(mark, version);
}

const app = startApp("dashboard", "dev", demoEnv(), "inherit");
let stopping = false;
async function shutdown(code: number) {
  if (stopping) return;
  stopping = true;
  await stopApps([app]);
  process.exit(code);
}
app.once("exit", () => void shutdown(1));
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => void shutdown(0));
await waitFor(DASHBOARD);
console.log(`\n  Demo  ${DASHBOARD}\n`);

import { execFile } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { seedDemo } from "../../scripts/demo-seed.ts";
import { assertPortsFree, DASHBOARD, DEMO_STATE, demoEnv, root, startApp, stopApps, waitFor } from "../../scripts/local.ts";

/** Everything in the demo's database, as text. */
function contents() {
  const folder = `${DEMO_STATE}/v3/d1/miniflare-D1DatabaseObject`;
  const [file] = readdirSync(folder).filter((name) => name.endsWith(".sqlite") && name !== "metadata.sqlite");
  const db = new DatabaseSync(`${folder}/${file}`, { readOnly: true });
  try {
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%' AND name <> 'd1_migrations' ORDER BY name").all();
    return JSON.stringify(tables.map(({ name }) => [name, db.prepare(`SELECT * FROM ${name} ORDER BY 1`).all()]));
  } finally {
    db.close();
  }
}

/** Fills the demo's database twice, and starts the demo. */
export default async function setup() {
  await assertPortsFree([3001]);
  rmSync(DEMO_STATE, { recursive: true, force: true });
  const output = `${root}apps/dashboard/.cloudflare/output`;
  await Promise.all([
    promisify(execFile)("pnpm", ["--filter", "@retrace/dashboard", "build"], { cwd: root, env: demoEnv(), maxBuffer: 10_000_000 }),
    seedDemo(false),
  ]);
  const first = contents();
  await seedDemo(false, false);
  if (contents() !== first) throw new Error("Seeding the demo again changed its data");

  const app = startApp("dashboard", "preview", demoEnv());
  const stop = async () => {
    await stopApps([app]);
    // This build is open to everyone, so do not leave it to be deployed as the dashboard.
    rmSync(output, { recursive: true, force: true });
  };
  try {
    await waitFor(DASHBOARD);
  } catch (error) {
    await stop();
    throw error;
  }
  return stop;
}

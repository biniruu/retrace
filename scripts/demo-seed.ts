// `pnpm demo:seed`: replace everything in the demo's storage with its data. On
// this computer, or in the deployed demo with --deployed.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { demoDatabase, demoReplayBucket } from "../config/resources.ts";
import { demoData } from "../demo/data.ts";
import type { Row } from "../demo/recordings.ts";
import { DEMO_STATE, root } from "./local.ts";

/** The most that fits in one argument of a command, and in one statement of D1. */
const MAX_SQL = 90_000;
const UPLOADS_AT_ONCE = 4;

const literal = (value: Row[string]) =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replaceAll("'", "''")}'`;

/** As few INSERT statements as the limit allows. */
function inserts(table: string, rows: Row[]): string[] {
  const columns = Object.keys(rows[0]);
  const statements: string[] = [];
  let values: string[] = [];
  let size = 0;
  const finish = () => {
    if (values.length) statements.push(`INSERT INTO ${table} (${columns.join(", ")}) VALUES ${values.join(",")}`);
    [values, size] = [[], 0];
  };
  for (const row of rows) {
    const value = `(${columns.map((column) => literal(row[column] ?? null)).join(",")})`;
    if (size + Buffer.byteLength(value) + 1 > MAX_SQL) finish();
    values.push(value);
    size += Buffer.byteLength(value) + 1;
  }
  finish();
  return statements;
}

const run = promisify(execFile);

/** Replace everything in the demo's database, and unless told otherwise, its replay files. */
export async function seedDemo(deployed: boolean, withFiles = true) {
  if (deployed && !process.env.RETRACE_DEMO_D1_ID) throw new Error("RETRACE_DEMO_D1_ID is not set. See the demo's deploy steps in README.md.");
  const where = deployed ? [] : ["--local", "--persist-to", DEMO_STATE];
  const cf = async (...args: string[]) =>
    (await run("pnpm", ["exec", "cf", ...args, "--quiet", ...where], { cwd: `${root}apps/ingest`, maxBuffer: 10_000_000 })).stdout;
  const query = (sql: string) => cf("d1", "raw", demoDatabase.id, `--sql=${sql}`);

  await cf("d1", "migrations", "apply", demoDatabase.id, "--dir", `${root}migrations`);
  const { tables, files } = demoData();
  const [{ results }] = JSON.parse(await query("SELECT id FROM sites")) as { results: { rows: string[][] } }[];
  if (results.rows.some(([id]) => id !== tables.sites[0].id)) {
    throw new Error("This database holds other sites, so it is not the demo's. Nothing was changed.");
  }

  const fill = async () => {
    await query(Object.keys(tables).map((table) => `DELETE FROM ${table}`).join("; "));
    for (const [table, rows] of Object.entries(tables)) for (const sql of inserts(table, rows)) await query(sql);
  };
  const queue = withFiles ? [...files] : [];
  const upload = async () => {
    for (let file = queue.shift(); file; file = queue.shift()) {
      const args = ["r2", "objects", "put", file.key, "--bucket-name", demoReplayBucket.name, "--content-type", "application/json", `--body=${file.body}`];
      // The local storage can be busy for a moment, and the network can fail.
      for (let tries = 1; ; tries++) {
        const error = await cf(...args).then(() => null, (error: unknown) => error);
        if (!error) break;
        if (tries === 4) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500 * tries));
      }
    }
  };
  await Promise.all([fill(), ...Array.from({ length: UPLOADS_AT_ONCE }, upload)]);
}

if (import.meta.main) await seedDemo(process.argv.includes("--deployed"));

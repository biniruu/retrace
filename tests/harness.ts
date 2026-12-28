import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import {
  applyMigrations, assertPortsFree, DASHBOARD, INGEST, localEnv, root,
  startAccess, startApp, STATE, stopApps, waitFor,
} from "../scripts/local.ts";

const PROBE_TOKEN = randomBytes(24).toString("hex");

export { DASHBOARD, INGEST };

export type Platform = {
  token: Awaited<ReturnType<typeof startAccess>>["token"];
  /** Process IDs of the preview servers, by app. */
  pids: Record<"ingest" | "dashboard", number>;
  stop(): Promise<void>;
};

/** Build both Workers and run them locally on empty storage. */
export async function startPlatform(): Promise<Platform> {
  const env = localEnv(PROBE_TOKEN);

  // Before anything is erased.
  await assertPortsFree([3001, 3002, 3003]);
  rmSync(STATE, { recursive: true, force: true });
  execFileSync("pnpm", ["build"], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"] });
  applyMigrations(env);

  const access = await startAccess();
  const ingest = startApp("ingest", "preview", env);
  const dashboard = startApp("dashboard", "preview", env);

  const stop = async () => {
    await stopApps([ingest, dashboard]);
    access.close();
    // This build trusts the stand-in issuer, so do not leave it to be deployed.
    for (const app of ["ingest", "dashboard"]) {
      rmSync(`${root}apps/${app}/.cloudflare/output`, { recursive: true, force: true });
    }
  };

  try {
    await Promise.all([waitFor(`${INGEST}/health`), waitFor(DASHBOARD)]);
  } catch (error) {
    await stop();
    throw error;
  }

  return { pids: { ingest: ingest.pid!, dashboard: dashboard.pid! }, stop, token: access.token };
}

const PATHS = ["/", "/about", "/pricing", "/blog", "/contact"];

export function makeRows(count: number, daysAgo = (i: number) => i % 30) {
  return Array.from({ length: count }, (_, i) => ({
    id: crypto.randomUUID().replaceAll("-", ""),
    day: new Date(Date.now() - daysAgo(i) * 86_400_000).toISOString().slice(0, 10),
    path: PATHS[i % PATHS.length],
    active_ms: 1000 * (i % 60),
  }));
}

export const postProbe = (path: string, body: BodyInit, token = PROBE_TOKEN) =>
  fetch(`${INGEST}/probe/${path}`, { method: "POST", body, headers: { "x-probe-token": token } });

export const postEvents = (rows: unknown) => postProbe("events", JSON.stringify(rows));

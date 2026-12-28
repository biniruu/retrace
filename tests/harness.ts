import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { type ChildProcess, execFileSync } from "node:child_process";
import { request } from "node:http";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import {
  assertPortsFree, DASHBOARD, INGEST, localEnv, prepareDatabase, root, SAMPLE,
  startAccess, startApp, STATE, stopApps, waitFor,
} from "../scripts/local.ts";

const PROBE_TOKEN = randomBytes(24).toString("hex");

export { DASHBOARD, INGEST, SAMPLE };

export type Platform = {
  token: Awaited<ReturnType<typeof startAccess>>["token"];
  /** Process IDs of the preview servers, by app. */
  pids: Record<"ingest" | "dashboard", number>;
  stop(): Promise<void>;
};

/** Open the one SQLite file in which the local simulation keeps a kind of storage. */
function openStorage(kind: "d1/miniflare-D1DatabaseObject" | "r2/miniflare-R2BucketObject", readOnly: boolean) {
  const folder = `${STATE}/v3/${kind}`;
  const files = readdirSync(folder).filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite");
  if (files.length !== 1) throw new Error(`Expected one file in ${folder}, found ${files.length}`);
  return new DatabaseSync(`${folder}/${files[0]}`, { readOnly, timeout: 5000 });
}

/** Change the local database directly, to set up a case that would be slow to reach. */
export function execute(sql: string, ...params: SQLInputValue[]) {
  const db = openStorage("d1/miniflare-D1DatabaseObject", false);
  try {
    db.prepare(sql).run(...params);
  } finally {
    db.close();
  }
}

/** A second site, for checking that sites are kept apart. */
export const OTHER_SITE = { key: "other-site", origin: "https://other.example" };

const addOtherSite = () =>
  execute(
    "INSERT INTO sites (id, name, public_key, origins, timezone) VALUES ('other', 'Other', ?, ?, 'Asia/Seoul')",
    OTHER_SITE.key, JSON.stringify([OTHER_SITE.origin]),
  );

/** Build both Workers and run them locally on empty storage. */
export async function startPlatform({ sampleSite = false } = {}): Promise<Platform> {
  const env = localEnv(PROBE_TOKEN);

  // Before anything is erased.
  await assertPortsFree([3001, 3002, 3003, ...(sampleSite ? [3004] : [])]);
  rmSync(STATE, { recursive: true, force: true });
  execFileSync("pnpm", ["build"], { cwd: root, env, stdio: ["ignore", "ignore", "inherit"] });
  prepareDatabase(env);
  addOtherSite();

  const access = await startAccess();
  const apps: ChildProcess[] = [];
  const start = (name: "ingest" | "dashboard") => {
    const app = startApp(name, "preview", env);
    apps.push(app);
    return app.pid!;
  };

  const stop = async () => {
    await stopApps(apps);
    access.close();
    // This build trusts the stand-in issuer, so do not leave it to be deployed.
    for (const app of ["ingest", "dashboard"]) {
      rmSync(`${root}apps/${app}/.cloudflare/output`, { recursive: true, force: true });
    }
  };

  try {
    // One at a time, because they share one local database. See scripts/dev.ts.
    const ingest = start("ingest");
    await waitFor(`${INGEST}/health`);
    const dashboard = start("dashboard");
    await waitFor(DASHBOARD);
    if (sampleSite) {
      apps.push(startApp("sample-site", "dev", env));
      await waitFor(SAMPLE);
    }
    return { pids: { ingest, dashboard }, stop, token: access.token };
  } catch (error) {
    await stop();
    throw error;
  }
}

/**
 * Read the local database directly, to check what is stored without an endpoint
 * that shows it. Opened read-only, so it cannot disturb the running Workers.
 */
export function query<Row = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): Row[] {
  const db = openStorage("d1/miniflare-D1DatabaseObject", true);
  try {
    return db.prepare(sql).all(...params).map((row) => ({ ...row })) as Row[];
  } finally {
    db.close();
  }
}

/** Every file in the local bucket whose key starts with `prefix`, in key order. */
export function storedFiles(prefix: string): { key: string; body: Buffer }[] {
  const db = openStorage("r2/miniflare-R2BucketObject", true);
  try {
    const rows = db.prepare("SELECT key, blob_id FROM _mf_objects ORDER BY key").all() as { key: string; blob_id: string }[];
    return rows
      .filter(({ key }) => key.startsWith(prefix))
      .map(({ key, blob_id }) => ({ key, body: readFileSync(`${STATE}/v3/r2/retrace-replays/blobs/${blob_id}`) }));
  } finally {
    db.close();
  }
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

/**
 * The status for a body of `size` bytes, sending only the first 1 KB of it.
 *
 * The Worker refuses by declared size, before the body has arrived. If the rest
 * is still being sent, the local server's write can fail with EPIPE, which it
 * reports as a 500. Sending no more than this leaves nothing to interrupt.
 */
export const postDeclaring = (path: string, size: number, headers: Record<string, string> = {}) =>
  new Promise<number | undefined>((resolve, reject) => {
    const req = request(`${INGEST}${path}`, {
      method: "POST",
      headers: { "x-probe-token": PROBE_TOKEN, "content-length": size, "user-agent": "node", ...headers },
      timeout: 10_000,
    }, (res) => {
      resolve(res.statusCode);
      req.destroy();
    });
    // Does nothing once the promise is resolved.
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("No answer before the rest of the body")));
    req.write(Buffer.alloc(1024));
  });

export const postProbeEvents = (rows: unknown) => postProbe("events", JSON.stringify(rows));

export const newId = () => randomBytes(16).toString("hex");

const NO_SOURCE = { referrerHost: null, utmSource: null, utmMedium: null, utmCampaign: null };

/** A valid batch: a new visit to the seeded sample site, with one page view. */
export const makeBatch = (path = "/") => {
  const startedAt = Date.now();
  return {
    site: "sample-site",
    viewport: 1280,
    session: { id: newId(), startedAt, entryPath: path, visitorId: null, ...NO_SOURCE },
    events: [{
      type: "pageview", id: newId(), startedAt, path, isEntry: true,
      activeMs: 0, maxScrollPct: 0, docW: 1280, docH: 2000, ...NO_SOURCE,
    }],
  };
};

/** One valid event of each other type, for a page view. */
export const eventsOf = (pageviewId: string, ts = Date.now()) => {
  return {
    click: {
      type: "click", id: newId(), pageviewId, ts, selector: "#tip-button",
      relX: 25, relY: 50, pageXPct: 12.5, pageY: 640, isRage: true, isDead: false,
    },
    move: { type: "move", pageviewId, cells: [3, 2, 60, 5] },
    custom: { type: "custom", id: newId(), pageviewId, ts, name: "signup", source: "code", props: { plan: "free" } },
  };
};

export const postBatch = (batch: unknown, origin = SAMPLE, headers: Record<string, string> = {}) =>
  fetch(`${INGEST}/v1/events`, {
    method: "POST",
    body: typeof batch === "string" ? batch : JSON.stringify(batch),
    headers: { "content-type": "text/plain", origin, ...headers },
  });

/** `path` is everything after the site key: session, page view, number and encoding. */
export const postChunk = (path: string, body: BodyInit, site = { key: "sample-site", origin: SAMPLE }) =>
  fetch(`${INGEST}/v1/replay/${site.key}/${path}`, {
    method: "POST", body, headers: { "content-type": "text/plain", origin: site.origin },
  });

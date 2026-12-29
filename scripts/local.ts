// Shared by `pnpm dev` and the tests: runs the Workers on this computer, next to
// a stand-in for the Cloudflare Access key endpoint.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import { fileURLToPath } from "node:url";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

export const root = fileURLToPath(new URL("..", import.meta.url));
export const STATE = `${root}.local/state`;
/** The demo's own storage. */
export const DEMO_STATE = `${root}.local/demo`;

export const DASHBOARD = "http://localhost:3001";
export const INGEST = "http://localhost:3002";
export const SAMPLE = "http://localhost:3004";

const D1_ID = "00000000-0000-4000-8000-000000000001";
const ACCESS_PORT = 3003;
const ISSUER = `http://127.0.0.1:${ACCESS_PORT}`;
const AUDIENCE = "local-test-audience";

type App = "ingest" | "dashboard" | "sample-site";

/** Settings for local Workers. They replace any deploy settings in the shell. */
export const localEnv = () => ({
  ...process.env,
  RETRACE_D1_ID: D1_ID,
  RETRACE_INGEST_ORIGIN: INGEST,
  RETRACE_ACCESS_ISSUER: ISSUER,
  RETRACE_ACCESS_AUDIENCE: AUDIENCE,
});

/** The same for the demo, which has no sign-in: SPEC.md section 10. */
export const demoEnv = () => ({ ...process.env, RETRACE_DEMO: "true", RETRACE_DEMO_D1_ID: "" });

/** Run a `cf d1` command on the local database. Only while no Worker has it open. */
function localD1(env: NodeJS.ProcessEnv, ...args: string[]) {
  execFileSync("pnpm", ["exec", "cf", "d1", ...args, "--local", "--persist-to", STATE], {
    cwd: `${root}apps/ingest`, env, stdio: ["ignore", "ignore", "inherit"],
  });
}

/** Run one SQL statement on the local or the deployed database, and return its rows. */
export function runSql(sql: string, deployed: boolean): Record<string, unknown>[] {
  const id = deployed ? process.env.RETRACE_D1_ID : D1_ID;
  if (!id) throw new Error("RETRACE_D1_ID is not set. See the deploy steps in README.md.");
  const output = execFileSync(
    "pnpm",
    ["exec", "cf", "d1", "raw", id, `--sql=${sql}`, "--quiet", ...(deployed ? [] : ["--local", "--persist-to", STATE])],
    { cwd: `${root}apps/ingest`, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  const { columns, rows } = JSON.parse(output)[0].results as { columns: string[]; rows: unknown[][] };
  return rows.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]])));
}

/** Bring the local database up to date, and add the sample site to it. */
export function prepareDatabase(env: NodeJS.ProcessEnv) {
  localD1(env, "migrations", "apply", D1_ID, "--dir", `${root}migrations`);
  localD1(env, "raw", D1_ID, `--sql=${readFileSync(`${root}scripts/seed.sql`, "utf8")}`);
}

/** Throw if anything is already listening, such as a running `pnpm dev`. */
export async function assertPortsFree(ports: number[]) {
  for (const port of ports) {
    const busy = await new Promise<boolean>((resolve) => {
      const socket = connect({ port, host: "localhost" });
      socket.once("connect", () => { socket.destroy(); resolve(true); });
      socket.once("error", () => resolve(false));
    });
    if (busy) throw new Error(`Port ${port} is in use. Stop the dev server or test run that holds it.`);
  }
}

export async function waitFor(url: string) {
  for (let i = 0; i < 150; i++) {
    if (await fetch(url).then(() => true, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`${url} did not start`);
}

type TokenOptions = { audience?: string; issuer?: string; expires?: string; wrongKey?: boolean };

/** Serve a fresh public key, and sign tokens with its private half. Keys are never saved. */
export async function startAccess() {
  const real = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(real.publicKey)), kid: "test", alg: "RS256", use: "sig" };
  const server = createServer((req, res) => {
    const found = req.url === "/cdn-cgi/access/certs";
    res.writeHead(found ? 200 : 404, { "content-type": "application/json" });
    res.end(found ? JSON.stringify({ keys: [jwk] }) : "{}");
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(ACCESS_PORT, "127.0.0.1", resolve);
  });

  return {
    close: () => void server.close(),
    token: ({ audience = AUDIENCE, issuer = ISSUER, expires = "5m", wrongKey = false }: TokenOptions = {}) =>
      new SignJWT({ email: "admin@example.test" })
        .setProtectedHeader({ alg: "RS256", kid: "test" })
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime(expires)
        .sign(wrongKey ? other.privateKey : real.privateKey),
  };
}

/**
 * Run a package script of one app. Detached, so stopApps() can end its whole
 * process group. If this process dies without calling it, even by SIGKILL, a
 * small shell ends the group instead, so no server is left holding its port.
 */
export function startApp(
  app: App,
  script: "dev" | "preview",
  env: NodeJS.ProcessEnv,
  stdout: "ignore" | "inherit" = "ignore",
): ChildProcess {
  const child = spawn("pnpm", [script], {
    cwd: `${root}apps/${app}`, env, detached: true, stdio: ["ignore", stdout, "inherit"],
  });
  // `read` returns when this process ends, because that closes the pipe.
  const guard = spawn("sh", ["-c", 'read -r _; kill -TERM -"$1"', "guard", String(child.pid)], {
    detached: true, stdio: ["pipe", "ignore", "ignore"],
  });
  child.once("exit", () => guard.kill());
  return child;
}

export async function stopApps(children: ChildProcess[]) {
  for (const child of children) {
    const running = child.exitCode === null && child.signalCode === null;
    const gone = running ? new Promise((r) => child.once("exit", r)) : undefined;
    try {
      process.kill(-child.pid!, "SIGTERM");
    } catch {
      // The whole group has already ended.
    }
    await gone;
  }
}

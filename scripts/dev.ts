// `pnpm dev`: both Workers, the sample site, the stand-in Access issuer, and a
// proxy that signs in.
//
// The dashboard has no sign-in bypass. Instead, the proxy on port 3000 adds the
// same kind of signed token that Cloudflare Access adds in production.
import type { ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, request } from "node:http";
import { connect } from "node:net";
import { pipeline } from "node:stream";
import {
  applyMigrations, assertPortsFree, DASHBOARD, INGEST, localEnv,
  SAMPLE, startAccess, startApp, stopApps, waitFor,
} from "./local.ts";

const PORT = 3000;
const dashboardPort = Number(new URL(DASHBOARD).port);

// Whoever reaches the proxy is signed in. It listens on this computer only, and
// checking Host stops a web page from reaching it through its own domain name.
const isLocal = (req: IncomingMessage) =>
  req.headers.host === `localhost:${PORT}` || req.headers.host === `127.0.0.1:${PORT}`;

await assertPortsFree([PORT, dashboardPort, Number(new URL(INGEST).port), 3003, Number(new URL(SAMPLE).port)]);

const env = localEnv(randomBytes(24).toString("hex"));
applyMigrations(env);
const access = await startAccess();

const proxy = createServer(async (req, res) => {
  if (!isLocal(req)) return void res.writeHead(403).end();

  const headers = { ...req.headers, "cf-access-jwt-assertion": await access.token() };
  const upstream = request(
    { host: "localhost", port: dashboardPort, method: req.method, path: req.url, headers },
    (from) => {
      res.writeHead(from.statusCode!, from.headers);
      // Unlike pipe(), this also ends the response if the dashboard stops partway.
      pipeline(from, res, () => {});
    },
  );
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502);
    res.end();
  });
  // The browser cancelled: stop the dashboard's work too.
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
});

// Hot reload runs over a WebSocket. It reads no data, so it gets no token.
proxy.on("upgrade", (req, socket, head) => {
  if (!isLocal(req)) return void socket.destroy();
  const upstream = connect(dashboardPort, "localhost", () => {
    let lines = `${req.method} ${req.url} HTTP/1.1\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      lines += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
    }
    upstream.write(`${lines}\r\n`);
    upstream.write(head);
    socket.pipe(upstream).pipe(socket);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

const apps: ChildProcess[] = [];
let stopping = false;

function start(name: Parameters<typeof startApp>[0]) {
  if (stopping) return;
  const app = startApp(name, "dev", env, "inherit");
  apps.push(app);
  app.once("exit", () => {
    if (!stopping) console.error(`The ${name} server stopped, so \`pnpm dev\` is stopping too.`);
    void shutdown(1);
  });
}

async function shutdown(code: number) {
  if (stopping) return;
  stopping = true;
  proxy.close();
  proxy.closeAllConnections();
  access.close();
  await stopApps(apps);
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => void shutdown(0));

try {
  // One Worker at a time: they share one local database, and two opening it at
  // the same moment can fail with "database is locked".
  start("ingest");
  await waitFor(`${INGEST}/health`);
  start("dashboard");
  start("sample-site");
  await Promise.all([waitFor(DASHBOARD), waitFor(SAMPLE)]);
  // Opened last, so that an answer on this port means everything is ready.
  await new Promise<void>((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(PORT, "127.0.0.1", resolve);
  });
  console.log(`
  Dashboard (signed in)  http://localhost:${PORT}
  Dashboard (direct)     ${DASHBOARD}
  Ingest                 ${INGEST}
  Sample site            ${SAMPLE}
`);
} catch (error) {
  console.error(error);
  await shutdown(1);
}

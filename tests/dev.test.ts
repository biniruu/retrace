import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { type OutgoingHttpHeaders, request } from "node:http";
import { after, before, test } from "node:test";
import { assertPortsFree, DASHBOARD, INGEST, root, SAMPLE, waitFor } from "../scripts/local.ts";

const PROXY = "http://localhost:3000";
let dev: ChildProcess;

before(async () => {
  await assertPortsFree([3000, 3001, 3002, 3003, 3004]);
  dev = spawn(process.execPath, ["scripts/dev.ts"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  await waitFor(PROXY);
});

after(async () => {
  if (!dev || dev.exitCode !== null || dev.signalCode !== null) return;
  const gone = once(dev, "exit");
  dev.kill("SIGTERM");
  await gone;
});

test("the dev proxy signs requests in", async () => {
  const res = await fetch(`${PROXY}/api/sessions`);
  assert.equal(res.status, 200, await res.text());
});

test("without the proxy, the dev dashboard refuses", async () => {
  assert.equal((await fetch(`${DASHBOARD}/api/sessions`)).status, 401);
});

test("the sample site serves its page, and only its page", async () => {
  const res = await fetch(SAMPLE);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<h1>Growing ferns indoors<\/h1>/);
  assert.equal((await fetch(`${SAMPLE}/missing`)).status, 404);
});

test("the dev ingest server serves the tracker", async () => {
  const res = await fetch(`${INGEST}/r.js`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /javascript/);
});

/** The status of a raw request; fetch() cannot set Host or open a WebSocket this way. */
const statusOf = (path: string, headers: OutgoingHttpHeaders) =>
  new Promise<number | undefined>((resolve, reject) => {
    request(`${PROXY}${path}`, { headers }, (res) => {
      res.resume();
      resolve(res.statusCode);
    })
      .on("upgrade", (res, socket) => {
        socket.destroy();
        resolve(res.statusCode);
      })
      .on("error", reject)
      .end();
  });

test("the dev proxy refuses a request for another host name", async () => {
  assert.equal(await statusOf("/api/sessions", { host: "attacker.example" }), 403);
});

test("hot reload connects through the proxy, but not for another host name", async () => {
  const client = await (await fetch(`${PROXY}/@vite/client`)).text();
  const token = client.match(/wsToken = "([^"]+)"/)?.[1];
  assert.ok(token, "Vite's client script holds its WebSocket token");
  const headers = {
    connection: "Upgrade",
    upgrade: "websocket",
    "sec-websocket-version": "13",
    "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
    "sec-websocket-protocol": "vite-hmr",
  };
  assert.equal(await statusOf(`/?token=${token}`, headers), 101);
  await assert.rejects(statusOf(`/?token=${token}`, { ...headers, host: "attacker.example" }));
});

// Last, because it ends the dev server.
test("killing the dev server leaves nothing running", async () => {
  dev.kill("SIGKILL");
  const deadline = Date.now() + 10_000;
  for (;;) {
    try {
      return await assertPortsFree([3000, 3001, 3002, 3003, 3004]);
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
});

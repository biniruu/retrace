import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { request } from "node:http";
import { after, before, test } from "node:test";
import { assertPortsFree, DASHBOARD, root, waitFor } from "../scripts/local.ts";

const PROXY = "http://localhost:3000";
let dev: ChildProcess;

before(async () => {
  await assertPortsFree([3000, 3001, 3002, 3003]);
  dev = spawn(process.execPath, ["scripts/dev.ts"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  await waitFor(PROXY);
});

after(async () => {
  if (dev?.exitCode !== null) return;
  const gone = once(dev, "exit");
  dev.kill("SIGTERM");
  await gone;
});

test("the dev proxy signs requests in", async () => {
  const res = await fetch(`${PROXY}/api/probe`);
  assert.equal(res.status, 200, await res.text());
});

test("without the proxy, the dev dashboard refuses", async () => {
  assert.equal((await fetch(`${DASHBOARD}/api/probe`)).status, 401);
});

test("the dev proxy refuses a request for another host name", async () => {
  const status = await new Promise((resolve, reject) => {
    request(`${PROXY}/api/probe`, { headers: { host: "attacker.example" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject).end();
  });
  assert.equal(status, 403);
});

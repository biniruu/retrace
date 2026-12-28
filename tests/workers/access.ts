import assert from "node:assert/strict";
import { test } from "node:test";
import { DASHBOARD, INGEST, newId } from "../harness.ts";
import { api, platform } from "./platform.ts";

test("the shell is static and holds no data", async () => {
  const res = await fetch(DASHBOARD);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /<h1>Recordings<\/h1>/);
  assert.match(html, /Loading/);
});

test("the API accepts only a valid Access token", async () => {
  const cases: [string, string | undefined, number][] = [
    ["valid", await platform.token(), 200],
    ["missing", undefined, 401],
    ["malformed", "not-a-token", 401],
    ["wrong audience", await platform.token({ audience: "someone-else" }), 401],
    ["wrong issuer", await platform.token({ issuer: "https://evil.example" }), 401],
    ["expired", await platform.token({ expires: "-5m" }), 401],
    ["wrong key", await platform.token({ wrongKey: true }), 401],
  ];
  const none = newId();
  const paths: [string, number][] = [
    ["/api/sessions", 200],
    [`/api/sessions/${none}`, 404],
    [`/api/sessions/${none}/chunks/${none}/0`, 404],
  ];
  for (const [path, found] of paths) {
    for (const [name, token, status] of cases) {
      const expected = status === 200 ? found : status;
      assert.equal((await api(path, token)).status, expected, `${path}: ${name}`);
    }
  }
});

test("the ingest Worker answers only its own routes", async () => {
  for (const [method, path] of [["GET", "/"], ["GET", "/v1/events"], ["POST", "/v1/config/sample-site"], ["DELETE", "/v1/forget"], ["POST", "/v1/other"]]) {
    assert.equal((await fetch(`${INGEST}${path}`, { method })).status, 404, `${method} ${path}`);
  }
});

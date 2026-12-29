import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { root } from "../../scripts/local.ts";
import { DASHBOARD, INGEST } from "../harness.ts";
import { api, platform } from "./platform.ts";
import { isChange, PAGES, ROUTES } from "./routes.ts";

test("the shell is static and holds no data", async () => {
  const res = await fetch(DASHBOARD);
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /<h1>Overview<\/h1>/);
  assert.match(html, /Loading/);
});

test("the list of routes here is complete", () => {
  const folder = `${root}apps/dashboard/app/api`;
  const found = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith("/route.ts")).flatMap((file) =>
    [...readFileSync(`${folder}/${file}`, "utf8").matchAll(/^export (?:const|async function|function) ([A-Z]+)\b/gm)]
      .map(([, method]) => `${method} ${file.slice(0, -"/route.ts".length)}`));
  assert.deepEqual(ROUTES.map(({ method, file }) => `${method} ${file}`).sort(), found.sort());
});

test("the API accepts only a valid Access token", async () => {
  const tokens: [string, string | undefined][] = [
    ["missing", undefined],
    ["malformed", "not-a-token"],
    ["wrong audience", await platform.token({ audience: "someone-else" })],
    ["wrong issuer", await platform.token({ issuer: "https://evil.example" })],
    ["expired", await platform.token({ expires: "-5m" })],
    ["wrong key", await platform.token({ wrongKey: true })],
  ];
  const valid = await platform.token();
  const headers = { "sec-fetch-site": "same-origin" };
  for (const { method, path, status } of ROUTES) {
    for (const [name, token] of tokens) {
      assert.equal((await api(path, token, { method, headers })).status, 401, `${method} ${path}: ${name}`);
    }
    const res = await api(path, valid, { method, headers, ...(isChange(method) && { body: "{}" }) });
    assert.equal(res.status, status, `${method} ${path}`);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
    assert.match(res.headers.get("content-security-policy") ?? "", /default-src 'none'.*sandbox/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  }
});

test("the API refuses bad input, and changes from another site", async () => {
  const token = await platform.token();
  for (const { method, path, bad } of ROUTES) {
    if (bad) {
      const init = { method, headers: { "sec-fetch-site": "same-origin" }, ...(bad.body !== undefined && { body: JSON.stringify(bad.body) }) };
      assert.equal((await api(bad.path ?? path, token, init)).status, 400, `${method} ${path}: bad input`);
    }
    if (!isChange(method)) continue;
    if (method !== "DELETE") {
      assert.equal((await api(path, token, { method, headers: { "sec-fetch-site": "same-origin" }, body: "{" })).status, 400, `${method} ${path}: not JSON`);
    }
    for (const from of ["cross-site", "same-site", "none", undefined]) {
      const res = await api(path, token, { method, headers: from ? { "sec-fetch-site": from } : {}, body: "{}" });
      assert.equal(res.status, 403, `${method} ${path}: from ${from}`);
    }
  }
});

test("pages have a strict Content Security Policy", async () => {
  for (const path of PAGES) {
    const res = await fetch(`${DASHBOARD}${path}`);
    assert.equal(res.status, 200, path);
    assert.doesNotMatch(await res.text(), /class="demo"/, path);
    const policy = Object.fromEntries((res.headers.get("content-security-policy") ?? "").split("; ").map((rule) => rule.split(/ (.*)/s)));
    assert.match(policy["script-src"], /^'self'( 'sha256-[\w+/=]+')+$/, path);
    assert.equal(policy["default-src"], "'none'");
    assert.equal(policy["connect-src"], "'self'");
    assert.equal(policy["frame-ancestors"], "'none'");
  }
});

test("the ingest Worker answers only its own routes", async () => {
  for (const [method, path] of [["GET", "/"], ["GET", "/v1/events"], ["POST", "/v1/config/sample-site"], ["DELETE", "/v1/forget"], ["POST", "/v1/other"]]) {
    assert.equal((await fetch(`${INGEST}${path}`, { method })).status, 404, `${method} ${path}`);
  }
});

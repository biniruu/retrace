import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { DEMO_NOW } from "../../config/resources.ts";
import { demoData } from "../../demo/data.ts";
import { DAY_MS, isId } from "../../packages/shared/src/index.ts";
import { demoEnv, root } from "../../scripts/local.ts";

const data = demoData();

test("the demo's data is the same every time, and all of it is before its now", () => {
  assert.equal(JSON.stringify(demoData()), JSON.stringify(data));
  for (const { started_at, last_seen_at } of data.tables.sessions) {
    assert.ok(Number(started_at) > DEMO_NOW - 91 * DAY_MS && Number(last_seen_at) < DEMO_NOW);
  }
  for (const { ts } of [...data.tables.clicks, ...data.tables.events]) assert.ok(Number(ts) < DEMO_NOW);
});

test("the demo holds only its own made-up site, and nothing that was typed", () => {
  const text = JSON.stringify(data);
  assert.doesNotMatch(text, /localhost|127\.0\.0\.1|sam@|sample-site|Do ferns like coffee/);
  assert.deepEqual(data.tables.sites.map(({ public_key }) => public_key), ["fern-and-field"]);
  for (const table of ["sessions", "pageviews", "clicks", "move_grids", "events", "funnels", "click_events"]) {
    assert.deepEqual([...new Set(data.tables[table].map(({ site_id }) => site_id))], ["fern-and-field"], table);
  }
  const replayed = new Set(data.tables.sessions.filter(({ replay_chunks }) => Number(replay_chunks) > 0).map(({ id }) => id));
  assert.ok(replayed.size >= 14);
  for (const { key } of data.files) {
    const [, site, session, view] = key.split("/");
    assert.ok(site === "fern-and-field" && replayed.has(session) && isId(view), key);
  }
});

test("nothing in the dashboard reads the clock but lib/now.ts", () => {
  const folder = `${root}apps/dashboard`;
  for (const part of ["app", "lib"]) {
    for (const file of readdirSync(`${folder}/${part}`, { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(file) || file === "now.ts") continue;
      assert.doesNotMatch(readFileSync(`${folder}/${part}/${file}`, "utf8"), /Date\.now\(|new Date\(\)/, file);
    }
  }
});

/** The dashboard's settings for Cloudflare, as a build would read them. */
const configFor = (env: NodeJS.ProcessEnv) =>
  execFileSync(process.execPath, ["--input-type=module", "-e", `import config from "./cloudflare.config.ts"; console.log(JSON.stringify(config));`], {
    cwd: `${root}apps/dashboard`, env: { ...process.env, ...env }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
  });

test("the demo and the real dashboard share no storage, name or sign-in", () => {
  const settings = {
    RETRACE_D1_ID: "11111111-1111-4111-8111-111111111111", RETRACE_ACCESS_ISSUER: "https://team.example",
    RETRACE_ACCESS_AUDIENCE: "real-audience", RETRACE_INGEST_ORIGIN: "https://ingest.example",
  };
  const demoId = "22222222-2222-4222-8222-222222222222";
  const demo = configFor({ ...demoEnv(), ...settings, RETRACE_DEMO_D1_ID: demoId });
  assert.match(demo, /"retrace-demo"/);
  assert.match(demo, /"retrace-demo-replays"/);
  assert.ok(demo.includes(demoId));
  assert.doesNotMatch(demo, /1111|"retrace"|"retrace-replays"|"retrace-dashboard"|team\.example|real-audience|ingest\.example/);
  for (const RETRACE_DEMO of ["", "false", "1"]) {
    const real = configFor({ ...settings, RETRACE_DEMO, RETRACE_DEMO_D1_ID: demoId });
    assert.match(real, /"retrace-dashboard"/);
    assert.doesNotMatch(real, /2222|retrace-demo/);
  }
  assert.throws(() => configFor({ ...settings, RETRACE_DEMO: "true", RETRACE_DEMO_D1_ID: settings.RETRACE_D1_ID }), /needs a database of its own/);
});

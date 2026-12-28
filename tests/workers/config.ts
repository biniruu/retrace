import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { defaultBanner } from "../../packages/shared/src/index.ts";
import { root } from "../../scripts/local.ts";
import { execute, INGEST, query } from "../harness.ts";

const getConfig = (key: string) => fetch(`${INGEST}/v1/config/${key}`);
// Not the synchronous kind: it would stop this process from noticing that the
// Workers have closed an idle connection, and the next request would fail.
const site = (...args: string[]) =>
  new Promise<{ status: unknown; stderr: string }>((resolve) => {
    execFile("node", ["scripts/site.ts", ...args], { cwd: root }, (error, _, stderr) =>
      resolve({ status: error?.code ?? 0, stderr }));
  });

test("a site added by the script has a public config, cached for 5 minutes", async () => {
  const banner = { ...defaultBanner("split"), text: "It's fine?", policyUrl: "https://garden.example/privacy" };
  const added = await site(
    "add", "--key", "garden", "--name", "Joe's garden", "--origin", "https://garden.example",
    "--origin", "https://www.garden.example", "--timezone", "Asia/Seoul", "--consent", "split",
    "--mask", ".name", "--param", "page", "--banner", JSON.stringify(banner),
  );
  assert.equal(added.status, 0, added.stderr);
  const [{ id, name, origins }] = query("SELECT id, name, origins FROM sites WHERE public_key = 'garden'");
  assert.equal(name, "Joe's garden");
  execute("INSERT INTO click_events VALUES ('e1', ?, 'Buy', '#buy', 1), ('e2', 'other', 'Other', '#other', 1)", id as string);

  const res = await getConfig("garden");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "public, max-age=300");
  assert.equal(res.headers.get("access-control-allow-origin"), "*");
  // The whole answer: no ID, name, origins or time zone.
  assert.deepEqual(await res.json(), {
    consentMode: "split", banner, maskSelectors: [".name"], blockSelectors: [], allowedParams: ["page"],
    clickEvents: [{ name: "Buy", selector: "#buy" }],
  });

  // Editing changes only what is given.
  const edited = await site("edit", "--key", "garden", "--consent", "consent", "--block", "#map");
  assert.equal(edited.status, 0, edited.stderr);
  const config = (await (await getConfig("garden")).json()) as Record<string, unknown>;
  assert.deepEqual([config.consentMode, config.blockSelectors, config.maskSelectors], ["consent", ["#map"], [".name"]]);
  assert.deepEqual(query("SELECT origins FROM sites WHERE id = ?", id as string), [{ origins }]);

  assert.equal((await site("edit", "--key", "garden", "--archive")).status, 0);
  assert.equal((await getConfig("garden")).status, 404);
  execute("DELETE FROM click_events WHERE id IN ('e1', 'e2')");
});

test("a site without its own banner gets the default one", async () => {
  const config = (await (await getConfig("sample-site")).json()) as Record<string, unknown>;
  assert.deepEqual(config.banner, defaultBanner("record"));
});

test("an unknown site has no config", async () => {
  for (const key of ["someone-else", "Not%20A%20Key", ""]) assert.equal((await getConfig(key)).status, 404, key);
});

test("the script refuses wrong or missing settings", async () => {
  const before = query("SELECT * FROM sites");
  const good = ["add", "--key", "new", "--name", "New", "--origin", "https://new.example", "--timezone", "Asia/Seoul"];
  for (const [args, message] of [
    [good, /consentMode/],
    [[...good, "--consent", "always"], /consentMode/],
    [[...good, "--consent", "split", "--origin", "https://new.example/path"], /origins/],
    [["add", "--key", "sample-site"], /already a site/],
    [["edit", "--key", "nobody"], /no site/],
  ] as const) {
    const result = await site(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
  assert.deepEqual(query("SELECT * FROM sites"), before);
});

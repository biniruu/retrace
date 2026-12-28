import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, INGEST, makeBatch, postBatch, query } from "../harness.ts";
import { changeApi, getApi } from "./platform.ts";

const settings = {
  name: "New site", origins: ["https://new.example"], timezone: "Europe/Lisbon", consentMode: "split", banner: null,
  maskSelectors: [".name"], blockSelectors: ["#map"], allowedParams: ["q"],
};
type Listed = { id: string; key: string; isArchived: boolean; lastDataAt: number | null };
const listed = async (key: string) =>
  ((await (await getApi("/api/sites")).json()) as { sites: Listed[] }).sites.find((site) => site.key === key);
const configOf = (key: string) => fetch(`${INGEST}/v1/config/${key}`);

test("a site can be added, changed, archived and restored", async () => {
  const added = await changeApi("POST", "/api/sites", { key: "new-site", settings: { ...settings, extra: 1 } });
  assert.equal(added.status, 201);
  const { id } = (await added.json()) as { id: string };
  assert.deepEqual(await listed("new-site"), { id, key: "new-site", isArchived: false, lastDataAt: null, ...settings });
  assert.equal((await configOf("new-site")).status, 200);

  const batch = { ...makeBatch(), site: "new-site" };
  assert.equal((await postBatch(batch, "https://new.example")).status, 204);
  const { lastDataAt } = (await listed("new-site"))!;
  assert.ok(Math.abs(Date.now() - lastDataAt!) < 60_000);

  assert.equal((await changeApi("POST", "/api/sites", { key: "new-site", settings })).status, 409);

  const changed = { ...settings, name: "Renamed", consentMode: "consent" };
  assert.equal((await changeApi("PUT", `/api/sites/${id}`, { settings: changed, isArchived: true })).status, 204);
  assert.deepEqual(await listed("new-site"), { id, key: "new-site", isArchived: true, lastDataAt, ...changed });
  assert.equal((await configOf("new-site")).status, 404);
  assert.equal((await changeApi("PUT", `/api/sites/${id}`, { settings: changed, isArchived: false })).status, 204);
  assert.equal((await configOf("new-site")).status, 200);

  const wrong = await changeApi("PUT", `/api/sites/${id}`, { settings: { ...settings, name: "", timezone: "Mars" }, isArchived: false });
  assert.equal(wrong.status, 400);
  assert.deepEqual(((await wrong.json()) as { fields: string[] }).fields, ["name", "timezone"]);
  assert.equal((await changeApi("PUT", "/api/sites/none", { settings, isArchived: false })).status, 404);
  assert.equal((await listed("new-site"))?.isArchived, false);
});

test("the usage figures match what is stored", async () => {
  const usage = async () => {
    const { usage } = (await (await getApi("/api/usage")).json()) as { usage: { name: string; bytes: number; limit: number }[] };
    return Object.fromEntries(usage.map(({ name, ...rest }) => [name, rest]));
  };
  const before = await usage();
  execute(`INSERT INTO sessions (id, site_id, started_at, last_seen_at, local_day, entry_path, exit_path, replay_bytes) VALUES
    ('usage-1', 'sample', ?1, ?1, '2026-01-01', '/', '/', 1000000), ('usage-2', 'other', ?1, ?1, '2026-01-01', '/', '/', 500000),
    ('usage-3', 'sample', ?2, ?2, '2026-01-01', '/', '/', 7000000)`, Date.now(), Date.now() - 31 * 86_400_000);
  const today = new Date().toISOString().slice(0, 10);
  execute("INSERT INTO usage_daily VALUES (?, 0, 0) ON CONFLICT DO NOTHING", today);
  execute("UPDATE usage_daily SET replay_bytes = 123456 WHERE day = ?", today);
  const after = await usage();
  assert.equal(after.replays.bytes - before.replays.bytes, 1_500_000);
  assert.deepEqual(after.today, { bytes: 123_456, limit: 300_000_000 });
  const [{ size }] = query<{ size: number }>("SELECT page_count * page_size AS size FROM pragma_page_count, pragma_page_size");
  assert.ok(Math.abs(after.database.bytes - size) < size / 2 && after.database.bytes > 0, `${after.database.bytes} of ${size}`);
  execute("DELETE FROM sessions WHERE id LIKE 'usage-%'");
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, newId, postChunk, query } from "../harness.ts";
import { getApi, newSession, recent } from "./platform.ts";

const DAY_MS = 86_400_000;
const SITE = "heatmap";
const now = Date.now() - 2 * DAY_MS;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const insert = (table: string, row: Record<string, string | number | null>) =>
  execute(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, ...Object.values(row));

/** A visit of one page. */
function addView(path: string, device: string, more: Record<string, string | number | null> = {}, startedAt = now) {
  const [id, sessionId] = [newId(), newId()];
  insert("sessions", {
    id: sessionId, site_id: SITE, started_at: startedAt, last_seen_at: startedAt, local_day: dayOf(startedAt), entry_path: path, exit_path: path,
  });
  insert("pageviews", { id, site_id: SITE, session_id: sessionId, path, started_at: startedAt, local_day: dayOf(startedAt), device, ...more });
  return { id, sessionId, path, device, startedAt };
}
type Added = ReturnType<typeof addView>;

const addClick = (view: Added, selector: string, relX: number, relY: number, more: Record<string, number> = {}) =>
  insert("clicks", {
    id: newId(), site_id: SITE, session_id: view.sessionId, pageview_id: view.id, path: view.path, ts: view.startedAt + 1000, device: view.device,
    selector, rel_x: relX, rel_y: relY, page_x_pct: 40, page_y: 300, ...more,
  });

const addMoves = (view: Added, cells: Record<number, number>) =>
  insert("move_grids", {
    pageview_id: view.id, site_id: SITE, path: view.path, device: view.device, local_day: dayOf(view.startedAt), cells: JSON.stringify(cells),
    samples: Object.values(cells).reduce((sum, count) => sum + count, 0),
  });

const ask = async (query: string) => {
  const res = await getApi(`/api/heatmap?${recent(SITE)}&${query}`);
  assert.equal(res.status, 200);
  return (await res.json()) as any;
};

test("each view matches a small dataset counted by hand", async () => {
  const [a, b, c] = [
    addView("/a", "desktop", { max_scroll_pct: 25, view_h: 500, doc_h: 2000 }),
    addView("/a", "desktop", { max_scroll_pct: 100, view_h: 1000, doc_h: 2000 }),
    addView("/a", "desktop", { max_scroll_pct: 25, view_h: null, doc_h: null }),
  ];
  const others = [addView("/a", "mobile"), addView("/b", "desktop"), addView("/a", "desktop", {}, now - 60 * DAY_MS)];
  // An anonymous count has no session, and no part in a heatmap.
  insert("pageviews", { id: newId(), site_id: SITE, path: "/a", started_at: now, local_day: dayOf(now), device: "desktop" });

  addClick(a, "#buy", 50, 50, { is_rage: 1 });
  addClick(a, "#buy", 51, 51);
  addClick(b, "#buy", 90, 10, { is_dead: 1 });
  addClick(c, "main > p", 10, 10);
  for (const other of others) addClick(other, "#buy", 50, 50);
  addMoves(a, { 5: 2, 60: 1 });
  addMoves(b, { 60: 4, 7: 3 });
  for (const other of others) addMoves(other, { 5: 100 });

  const clicks = await ask("path=/a&device=desktop&view=clicks");
  assert.equal(clicks.views, 3);
  assert.equal(clicks.firstScreenPct, 37.5);
  assert.equal(clicks.snapshot, null);
  const group = { rage: 0, dead: 0, pageXPct: 40, pageY: 300 };
  assert.deepEqual(clicks.clicks, {
    total: 4,
    groups: [
      { ...group, selector: "#buy", clicks: 2, rage: 1, relX: 50.5, relY: 50.5 },
      { ...group, selector: "#buy", clicks: 1, dead: 1, relX: 90, relY: 10 },
      { ...group, selector: "main > p", clicks: 1, relX: 10, relY: 10 },
    ],
  });

  const moves = await ask("path=/a&device=desktop&view=moves");
  assert.deepEqual(moves.moves, { views: 2, cells: [{ cell: 5, samples: 2 }, { cell: 7, samples: 3 }, { cell: 60, samples: 5 }] });
  const scroll = await ask("path=/a&device=desktop&view=scroll");
  assert.deepEqual(scroll.depths, [{ pct: 25, views: 2 }, { pct: 100, views: 1 }]);

  const pages = await (await getApi(`/api/heatmap/pages?${recent(SITE)}`)).json();
  assert.deepEqual(pages, { pages: [
    { path: "/a", device: "desktop", views: 3 }, { path: "/a", device: "mobile", views: 1 }, { path: "/b", device: "desktop", views: 1 },
  ] });
  // Nothing at all is an answer too.
  assert.deepEqual((await ask("path=/none&device=tablet&view=clicks")).clicks, { total: 0, groups: [] });
  assert.deepEqual((await ask("path=/none&device=tablet&view=moves")).moves, { views: 0, cells: [] });
});

test("the background is the newest page view that still has a replay", async () => {
  const path = "/snapshots";
  const snapshot = { has_snapshot: 1 };
  addView(path, "desktop", snapshot, now - 31 * DAY_MS);
  const ask1 = async () => (await ask(`path=${path}&device=desktop&view=clicks`)).snapshot;
  assert.equal(await ask1(), null);
  addView(path, "desktop", snapshot, now - 20 * DAY_MS);
  const newest = addView(path, "desktop", snapshot, now - DAY_MS);
  addView(path, "desktop", { has_snapshot: 0 }, now);
  addView(path, "mobile", snapshot, now);
  addView("/other", "desktop", snapshot, now);
  assert.deepEqual(await ask1(), { sessionId: newest.sessionId, pageviewId: newest.id });
});

test("a page view has a snapshot once its first chunk has arrived", async () => {
  const { id, pageview } = await newSession();
  const has = () => query<{ has_snapshot: number }>("SELECT has_snapshot FROM pageviews WHERE id = ?", pageview)[0].has_snapshot;
  await postChunk(`${id}/${pageview}/1?enc=json`, "[]");
  assert.equal(has(), 0);
  await postChunk(`${id}/${pageview}/0?enc=json`, "[]");
  assert.equal(has(), 1);
});

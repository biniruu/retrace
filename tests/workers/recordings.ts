import assert from "node:assert/strict";
import { test } from "node:test";
import { execute, newId, postChunk } from "../harness.ts";
import { getApi, newSession, recent } from "./platform.ts";

const DAY_MS = 86_400_000;
const SITE = "recordings";
type Row = { id: string; startedAt: number };
type Answer = { sessions: Row[]; next: string | null };

/** Add a session directly, with any columns. Returns its ID. */
function addSession(startedAt: number, columns: Record<string, string | number | null> = {}, paths = ["/"], site = SITE) {
  const id = newId();
  const day = new Date(startedAt).toISOString().slice(0, 10);
  const row = {
    id, site_id: site, started_at: startedAt, last_seen_at: startedAt, local_day: day, entry_path: paths[0], exit_path: paths.at(-1)!,
    pageview_count: paths.length, device: "desktop", ...columns,
  };
  execute(`INSERT INTO sessions (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`, ...Object.values(row));
  for (const path of paths) {
    execute("INSERT INTO pageviews (id, site_id, session_id, path, started_at, local_day) VALUES (?, ?, ?, ?, ?, ?)", newId(), site, id, path, startedAt, day);
  }
  return id;
}

const list = async (query: string, site = SITE) => {
  const res = await getApi(`/api/sessions?${recent(site)}${query}`);
  assert.equal(res.status, 200, query);
  return (await res.json()) as Answer;
};

test("120 sessions fill three pages, each once, even when a new one arrives", async () => {
  const now = Date.now() - DAY_MS;
  // Many share a moment, so the order within it matters too.
  const added = Array.from({ length: 120 }, (_, i) => addSession(now - Math.floor(i / 7) * 1000, {}, ["/"], "pages"));
  const first = await list("", "pages");
  const late = addSession(now + 5000, {}, ["/"], "pages");
  const second = await list(`&before=${first.next}`, "pages");
  const third = await list(`&before=${second.next}`, "pages");
  const seen = [first, second, third].map((page) => page.sessions);
  assert.deepEqual(seen.map((rows) => rows.length), [50, 50, 20]);
  assert.equal(third.next, null);
  assert.deepEqual(new Set(seen.flat().map((row) => row.id)), new Set(added));
  const times = seen.flat().map((row) => row.startedAt);
  assert.deepEqual(times, times.toSorted((a, b) => b - a));
  assert.equal((await list("", "pages")).sessions[0].id, late);
  assert.equal((await getApi(`/api/sessions?${recent("pages")}&before=1`)).status, 400);
});

test("each filter finds the sessions it should, alone and together", async () => {
  const now = Date.now() - DAY_MS;
  const ids = {
    plain: addSession(now, { active_ms: 5000 }),
    blog: addSession(now, { device: "mobile", country: "NL", active_ms: 60_000 }, ["/", "/blog/ferns"]),
    search: addSession(now, { referrer_host: "search.example", country: "NL", is_returning: 1, active_ms: 30_000 }, ["/blog/moss", "/about"]),
    angry: addSession(now, { rage_count: 2, dead_count: 1, active_ms: 5001 }),
    lost: addSession(now, { quick_back_count: 1, device: "tablet", active_ms: 4999 }, ["/about", "/blog", "/about"]),
  };
  const cases: [query: string, expected: (keyof typeof ids)[]][] = [
    ["", ["plain", "blog", "search", "angry", "lost"]],
    ["&path=/about", ["search", "lost"]],
    ["&path=/blog/*", ["blog", "search"]],
    ["&device=mobile", ["blog"]],
    ["&country=NL", ["blog", "search"]],
    ["&referrer=search.example", ["search"]],
    ["&referrer=none", ["plain", "blog", "angry", "lost"]],
    ["&min=5", ["plain", "blog", "search", "angry"]],
    ["&max=5", ["plain", "lost"]],
    ["&returning=1", ["search"]],
    ["&returning=0", ["plain", "blog", "angry", "lost"]],
    ["&rage=1", ["angry"]],
    ["&dead=1", ["angry"]],
    ["&quick=1", ["lost"]],
    ["&country=NL&path=/blog/*&min=40", ["blog"]],
    ["&quick=1&device=desktop", []],
  ];
  for (const [query, expected] of cases) {
    const found = (await list(query)).sessions.map((row) => row.id).sort();
    assert.deepEqual(found, expected.map((name) => ids[name]).sort(), query);
  }
  for (const bad of ["path=blog", "path=/a*b*", "device=tv", "country=nl", "min=-1", "max=x", "returning=2", "rage=0"]) {
    const res = await getApi(`/api/sessions?${recent(SITE)}&${encodeURI(bad)}`);
    assert.equal(res.status, 400, bad);
    assert.deepEqual(((await res.json()) as { fields: string[] }).fields, [bad.split("=")[0]]);
  }
});

test("the dates are those of the site's own time zone", async () => {
  const at = Date.parse(`${new Date(Date.now() - 5 * DAY_MS).toISOString().slice(0, 10)}T20:00:00Z`);
  const day = new Date(at + DAY_MS).toISOString().slice(0, 10);
  // Further east it was already the next day.
  const id = addSession(at, { local_day: day }, ["/"], "east");
  const ids = async (from: string) =>
    ((await (await getApi(`/api/sessions?site=east&from=${from}&to=${from}`)).json()) as Answer).sessions.map((row) => row.id);
  assert.deepEqual(await ids(day), [id]);
  assert.deepEqual(await ids(new Date(at).toISOString().slice(0, 10)), []);
});

test("a replay is hidden once it is 30 days old, even if its file still exists", async () => {
  const { id, pageview } = await newSession();
  await postChunk(`${id}/${pageview}/0?enc=json`, "[]");
  const chunk = `/api/sessions/${id}/chunks/${pageview}/0`;
  const isListed = async () => (await list("", "sample")).sessions.some((row) => row.id === id);

  execute("UPDATE sessions SET started_at = ? WHERE id = ?", Date.now() - 30 * DAY_MS + 60_000, id);
  assert.equal((await getApi(chunk)).status, 200);
  assert.equal(await isListed(), true);

  execute("UPDATE sessions SET started_at = ? WHERE id = ?", Date.now() - 30 * DAY_MS, id);
  assert.equal((await getApi(chunk)).status, 404);
  assert.equal((await getApi(`/api/sessions/${id}`)).status, 404);
  assert.equal(await isListed(), false);
});

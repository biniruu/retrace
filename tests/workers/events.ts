import assert from "node:assert/strict";
import { test } from "node:test";
import { QUICK_BACK_MS, quickBacks } from "../../packages/shared/src/index.ts";
import { eventsOf, execute, makeBatch, newId, OTHER_SITE, postBatch, postDeclaring, query } from "../harness.ts";

/** Every stored visit and page view, to show that a refused request adds none. */
const storedVisits = () => [
  ...query("SELECT id FROM sessions ORDER BY id"), ...query("SELECT id FROM pageviews ORDER BY id"),
  ...query("SELECT id FROM clicks ORDER BY id"), ...query("SELECT id FROM events ORDER BY id"),
  ...query("SELECT pageview_id FROM move_grids ORDER BY pageview_id"),
];

test("a session and its page views are stored once, however often they are sent", async () => {
  const batch = makeBatch("/ferns");
  const second = {
    ...batch.events[0], id: newId(), path: "/moss", isEntry: false, startedAt: batch.session.startedAt + 5,
  };
  assert.equal((await postBatch(batch)).status, 204);
  assert.equal((await postBatch(batch)).status, 204);
  assert.equal((await postBatch({ ...batch, events: [second] })).status, 204);

  const { id, startedAt } = batch.session;
  const today = new Date(startedAt).toLocaleDateString("sv-SE", { timeZone: "Europe/London" });
  assert.deepEqual(
    query(`SELECT site_id, started_at, last_seen_at, local_day, entry_path, exit_path, pageview_count
           FROM sessions WHERE id = ?`, id),
    [{
      site_id: "sample", started_at: startedAt, last_seen_at: startedAt + 5, local_day: today,
      entry_path: "/ferns", exit_path: "/moss", pageview_count: 2,
    }],
  );
  assert.deepEqual(
    query(`SELECT id, site_id, path, started_at, local_day, is_entry
           FROM pageviews WHERE session_id = ? ORDER BY started_at`, id),
    [
      { id: batch.events[0].id, site_id: "sample", path: "/ferns", started_at: startedAt, local_day: today, is_entry: 1 },
      { id: second.id, site_id: "sample", path: "/moss", started_at: startedAt + 5, local_day: today, is_entry: 0 },
    ],
  );
});

test("the tracker can read the status of its request", async () => {
  for (const [batch, status] of [[makeBatch(), 204], ["{", 400]] as const) {
    const res = await postBatch(batch);
    assert.equal(res.status, status);
    assert.equal(res.headers.get("access-control-allow-origin"), "*");
  }
});

test("a refused batch stores nothing", async () => {
  const good = makeBatch();
  const [event] = good.events;
  const withSession = (change: object) => ({ ...good, session: { ...good.session, ...change } });
  const withEvent = (change: object) => ({ ...good, events: [{ ...event, ...change }] });
  const cases: [string, unknown, number][] = [
    ["not JSON", "{", 400],
    ["not an object", "[]", 400],
    ["no session", { ...good, session: undefined }, 400],
    ["a click without a session", { ...good, session: null, events: [event, eventsOf(event.id).click] }, 400],
    ["no events", { ...good, events: [] }, 400],
    ["too many events", { ...good, events: Array.from({ length: 31 }, () => ({ ...event, id: newId() })) }, 400],
    ["short session ID", withSession({ id: "abc" }), 400],
    ["upper-case session ID", withSession({ id: newId().toUpperCase().replace(/^./, "A") }), 400],
    ["bad page view ID", withEvent({ id: `${newId()}0` }), 400],
    ["unknown event type", withEvent({ type: "other" }), 400],
    ["one bad event among good ones", { ...good, events: [event, { ...event, id: 1 }] }, 400],
    ["path without a slash", withEvent({ path: "ferns" }), 400],
    ["time that is not a number", withEvent({ startedAt: "now" }), 400],
    ["unknown site", { ...good, site: "someone-else" }, 404],
  ];
  const before = storedVisits();
  for (const [name, body, status] of cases) {
    assert.equal((await postBatch(body)).status, status, name);
  }
  for (const origin of ["https://evil.example", "http://localhost:3004.evil.example", "null", ""]) {
    assert.equal((await postBatch(good, origin)).status, 403, `origin "${origin}"`);
  }
  assert.equal(await postDeclaring("/v1/events", 64 * 1024 + 1), 413);
  const bot = { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" };
  assert.equal((await postBatch(good, undefined, bot)).status, 403, "bot");
  assert.deepEqual(storedVisits(), before);
});

test("a site cannot add to another site's session", async () => {
  const batch = makeBatch();
  assert.equal((await postBatch(batch)).status, 204);
  const pageview = batch.events[0];
  const { click, move, custom } = eventsOf(pageview.id);
  const before = storedVisits();
  for (const events of [makeBatch("/forged").events, [{ ...pageview, activeMs: 5000 }, click, move, custom]]) {
    await postBatch({ site: OTHER_SITE.key, viewport: 1280, session: batch.session, events }, OTHER_SITE.origin);
  }
  assert.deepEqual(query("SELECT active_ms FROM pageviews WHERE id = ?", pageview.id), [{ active_ms: 0 }]);
  assert.deepEqual(storedVisits(), before);
  assert.deepEqual(
    query("SELECT site_id, exit_path FROM sessions WHERE id = ?", batch.session.id),
    [{ site_id: "sample", exit_path: "/" }],
  );
});

test("the server removes parameters that the site does not allow", async () => {
  execute("UPDATE sites SET allowed_params = '[\"page\"]' WHERE id = 'sample'");
  const batch = makeBatch("/a?email=x@example.test&page=2#x@example.test");
  assert.equal((await postBatch(batch)).status, 204);
  execute("UPDATE sites SET allowed_params = '[]' WHERE id = 'sample'");
  assert.deepEqual(query("SELECT entry_path FROM sessions WHERE id = ?", batch.session.id), [{ entry_path: "/a?page=2" }]);
  assert.deepEqual(query("SELECT path FROM pageviews WHERE session_id = ?", batch.session.id), [{ path: "/a?page=2" }]);
});

test("unknown fields are dropped, and a wrong clock is corrected", async () => {
  const batch = makeBatch();
  const res = await postBatch({
    ...batch,
    session: { ...batch.session, startedAt: 1, note: "secret" },
    events: [{ ...batch.events[0], startedAt: 9e15, note: "secret" }],
  });
  assert.equal(res.status, 204);
  const rows = [
    ...query("SELECT * FROM sessions WHERE id = ?", batch.session.id),
    ...query("SELECT * FROM pageviews WHERE session_id = ?", batch.session.id),
  ];
  assert.equal(rows.length, 2);
  assert.doesNotMatch(JSON.stringify(rows), /secret/);
  for (const row of rows) assert.ok(Math.abs(Date.now() - Number(row.started_at)) < 60_000);
});

const VISIT_TABLES = ["sessions", "pageviews", "clicks", "move_grids", "events"];
const USER_AGENT = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";

test("every event type is stored in its own table", async () => {
  const source = { referrerHost: "search.example", utmSource: "news", utmMedium: "email", utmCampaign: "spring" };
  const batch = makeBatch("/ferns");
  const { id, startedAt } = batch.session;
  const pageview = { ...batch.events[0], ...source, activeMs: 4000, maxScrollPct: 60 };
  const { click, move, custom } = eventsOf(pageview.id);
  const headers = { "user-agent": USER_AGENT, "cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "203.0.113.7" };
  const res = await postBatch(
    // The page view does not have to come first.
    { ...batch, viewport: 390, session: { ...batch.session, ...source }, events: [click, move, custom, pageview] },
    undefined, headers,
  );
  assert.equal(res.status, 204);

  const [session] = query("SELECT * FROM sessions WHERE id = ?", id);
  assert.match(String(session.country), /^([A-Z]{2}|null)$/);
  const { country } = session;
  const day = session.local_day;
  assert.deepEqual(session, {
    id, site_id: "sample", visitor_id: null, is_returning: 0, started_at: startedAt, last_seen_at: startedAt + 4000,
    local_day: day, entry_path: "/ferns", exit_path: "/ferns", referrer_host: "search.example", utm_source: "news",
    utm_medium: "email", utm_campaign: "spring", country, device: "mobile", browser: "Safari", os: "iOS",
    pageview_count: 1, active_ms: 4000, rage_count: 1, dead_count: 0, quick_back_count: 0, replay_bytes: 0, replay_chunks: 0,
  });
  assert.deepEqual(query("SELECT * FROM pageviews WHERE session_id = ?", id), [{
    id: pageview.id, site_id: "sample", session_id: id, path: "/ferns", started_at: startedAt, local_day: day, is_entry: 1,
    referrer_host: "search.example", utm_source: "news", utm_medium: "email", utm_campaign: "spring", country,
    device: "mobile", active_ms: 4000, max_scroll_pct: 60, doc_w: 1280, doc_h: 2000, has_snapshot: 0,
  }]);
  assert.deepEqual(query("SELECT * FROM clicks WHERE session_id = ?", id), [{
    id: click.id, site_id: "sample", session_id: id, pageview_id: pageview.id, path: "/ferns", ts: click.ts,
    device: "mobile", selector: "#tip-button", rel_x: 25, rel_y: 50, page_x_pct: 12.5, page_y: 640, is_rage: 1, is_dead: 0,
  }]);
  assert.deepEqual(query("SELECT * FROM move_grids WHERE pageview_id = ?", pageview.id), [{
    pageview_id: pageview.id, site_id: "sample", path: "/ferns", device: "mobile", local_day: day, cells: "[3,2,60,5]", samples: 7,
  }]);
  assert.deepEqual(query("SELECT * FROM events WHERE session_id = ?", id), [{
    id: custom.id, site_id: "sample", session_id: id, pageview_id: pageview.id, ts: custom.ts, local_day: day,
    name: "signup", source: "code", props: '{"plan":"free"}',
  }]);

  // Neither in the visit just stored nor in any other table.
  const tables = query<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").map((table) => table.name);
  const everything = JSON.stringify(tables.map((table) => query(`SELECT * FROM "${table}"`)));
  assert.doesNotMatch(everything, /203\.0\.113|127\.0\.0\.1|::1|Mozilla|AppleWebKit/);
});

test("the day is the date in the site's own time zone", async () => {
  // The last 20:00 UTC: past midnight in Seoul, and not yet in London.
  const ms = Math.floor((Date.now() - 20 * 3_600_000) / 86_400_000) * 86_400_000 + 20 * 3_600_000;
  const utcDate = (time: number) => new Date(time).toISOString().slice(0, 10);
  for (const [site, origin, day] of [
    ["sample-site", undefined, utcDate(ms)],
    [OTHER_SITE.key, OTHER_SITE.origin, utcDate(ms + 86_400_000)],
  ] as const) {
    const batch = makeBatch();
    const [pageview] = batch.events;
    const { move, custom } = eventsOf(pageview.id);
    const events = [{ ...pageview, startedAt: ms }, move, { ...custom, ts: ms }];
    const sent = { ...batch, site, session: { ...batch.session, startedAt: ms }, events };
    assert.equal((await postBatch(sent, origin)).status, 204);
    const days = ["sessions", "pageviews", "events"].map((table) =>
      query(`SELECT local_day FROM ${table} WHERE ${table === "sessions" ? "id" : "session_id"} = ?`, batch.session.id)[0]);
    days.push(query("SELECT local_day FROM move_grids WHERE pageview_id = ?", pageview.id)[0]);
    assert.deepEqual(days, Array(4).fill({ local_day: day }), site);
  }
});

test("an anonymous page count has no session", async () => {
  const batch = makeBatch("/anonymous");
  const sessions = query("SELECT COUNT(*) FROM sessions");
  assert.equal((await postBatch({ ...batch, session: null })).status, 204);
  assert.deepEqual(query("SELECT id, session_id, device FROM pageviews WHERE path = '/anonymous'"),
    [{ id: batch.events[0].id, session_id: null, device: "desktop" }]);
  assert.deepEqual(query("SELECT COUNT(*) FROM sessions"), sessions);
});

test("an anonymous page view joins the session of a visitor who then accepts, in either order", async () => {
  for (const reversed of [false, true]) {
    const batch = makeBatch();
    const [pageview] = batch.events;
    const sent = [{ ...batch, session: null }, { ...batch, events: [{ ...pageview, activeMs: 3000 }] }];
    for (const body of reversed ? sent.reverse() : sent) assert.equal((await postBatch(body)).status, 204);
    assert.deepEqual(query("SELECT session_id, active_ms FROM pageviews WHERE id = ?", pageview.id),
      [{ session_id: batch.session.id, active_ms: 3000 }]);
    assert.deepEqual(query("SELECT pageview_count FROM sessions WHERE id = ?", batch.session.id), [{ pageview_count: 1 }]);
  }
});

test("a visitor who comes back is marked, on their own site only", async () => {
  const visitorId = newId();
  const visit = async (startedAt: number, site = {}, origin?: string) => {
    const batch = makeBatch();
    // The ID can arrive after the session has started, when the visitor accepts.
    assert.equal((await postBatch({ ...batch, ...site, session: { ...batch.session, startedAt } }, origin)).status, 204);
    const session = { ...batch.session, startedAt, visitorId };
    assert.equal((await postBatch({ ...batch, ...site, session }, origin)).status, 204);
    return query("SELECT visitor_id, is_returning FROM sessions WHERE id = ?", batch.session.id)[0];
  };
  const now = Date.now();
  assert.deepEqual(await visit(now - 9000), { visitor_id: visitorId, is_returning: 0 });
  assert.deepEqual(await visit(now - 5000), { visitor_id: visitorId, is_returning: 1 });
  assert.deepEqual(await visit(now, { site: OTHER_SITE.key }, OTHER_SITE.origin), { visitor_id: visitorId, is_returning: 0 });
});

test("batches sent twice and out of order leave the same rows as once in order", async () => {
  /** Three batches of one visit to two pages, as the tracker would send them. */
  const makeVisit = () => {
    const first = makeBatch("/a");
    const { session } = first;
    const a = first.events[0];
    const b = { ...makeBatch("/b").events[0], startedAt: a.startedAt + 6000, isEntry: false };
    const early = eventsOf(a.id, a.startedAt + 1);
    const late = eventsOf(b.id, b.startedAt + 1);
    return [
      { ...first, events: [{ ...a, activeMs: 1000, maxScrollPct: 10 }, early.click, early.move] },
      {
        ...first,
        events: [
          { ...a, activeMs: 5000, maxScrollPct: 80, docH: 2400 }, early.custom, { ...early.move, cells: [3, 4, 60, 5, 61, 1] },
          { ...early.click, id: newId(), isRage: false, isDead: true },
        ],
      },
      { ...first, session: { ...session, visitorId: newId() }, events: [{ ...b, activeMs: 3000 }, late.click, late.custom] },
    ];
  };
  const rowsAfter = async (order: number[]) => {
    const batches = makeVisit();
    for (const i of order) assert.equal((await postBatch(batches[i])).status, 204);
    const { session, events: [{ startedAt }] } = batches[0] as ReturnType<typeof makeBatch>;
    const tables = VISIT_TABLES.map((table) => query(
      table === "move_grids"
        ? "SELECT m.* FROM move_grids m JOIN pageviews p ON p.id = m.pageview_id WHERE p.session_id = ?"
        : `SELECT * FROM ${table} WHERE ${table === "sessions" ? "id" : "session_id"} = ?`, session.id));
    // IDs and times differ between visits, so compare them by what they are.
    const plain = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([name, value]) => [
      name, /(^|_)id$/.test(name) && name !== "site_id" && value !== null ? "ID" : typeof value === "number" && value > 1e12 ? value - startedAt : value,
    ]));
    return tables.map((rows) => rows.map((row) => JSON.stringify(plain(row))).sort());
  };
  const expected = await rowsAfter([0, 1, 2]);
  assert.deepEqual(expected.map((rows) => rows.length), [1, 2, 3, 1, 2]);
  assert.match(expected[0][0], /"pageview_count":2,"active_ms":8000,"rage_count":2,"dead_count":1/);
  for (const order of [[2, 1, 0], [1, 0, 2, 1, 0, 2], [0, 0, 2, 2, 1, 1]]) {
    assert.deepEqual(await rowsAfter(order), expected, order.join());
  }
});

test("a click that turns out to be dead is marked, whichever arrives first", async () => {
  const batch = makeBatch();
  const { click } = eventsOf(batch.events[0].id);
  const other = eventsOf(batch.events[0].id).click;
  const dead = (event: typeof click) => ({ ...event, isDead: true });
  await postBatch({ ...batch, events: [batch.events[0], click, dead(other)] });
  await postBatch({ ...batch, events: [batch.events[0], dead(click), other] });
  await postBatch({ ...batch, events: [batch.events[0], click] });
  assert.deepEqual(query("SELECT is_dead FROM clicks WHERE session_id = ?", batch.session.id), [{ is_dead: 1 }, { is_dead: 1 }]);
  assert.deepEqual(query("SELECT dead_count, rage_count FROM sessions WHERE id = ?", batch.session.id), [{ dead_count: 2, rage_count: 2 }]);
});

test("quick backs are counted by the same rule as in the tracker's shared code", async () => {
  const visits: [string, number][][] = [
    [["/a", 9000], ["/b", QUICK_BACK_MS - 1], ["/a", 0]],
    [["/a", 9000], ["/b", QUICK_BACK_MS], ["/a", 0]],
    [["/a", 0], ["/a", 0], ["/a", 0]],
    [["/a", 0], ["/b", 100], ["/a", 100], ["/b", 100], ["/c", 0]],
  ];
  const expected = [1, 0, 0, 2];
  for (const [i, pages] of visits.entries()) {
    const batch = makeBatch();
    const [first] = batch.events;
    const events = pages.map(([path, activeMs], n) => ({ ...first, id: newId(), path, activeMs, startedAt: first.startedAt + n }));
    await postBatch({ ...batch, events: events.toReversed() });
    assert.deepEqual(query("SELECT quick_back_count FROM sessions WHERE id = ?", batch.session.id), [{ quick_back_count: expected[i] }]);
    assert.equal(quickBacks(events).length, expected[i]);
  }
});

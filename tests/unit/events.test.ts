import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_GRID_CELLS, parseBatch, parseEvent } from "../../packages/shared/src/index.ts";

const id = "0123456789abcdef".repeat(2);
const source = { referrerHost: "search.example", utmSource: "news", utmMedium: null, utmCampaign: null };
const session = { id, startedAt: 1, entryPath: "/", visitorId: null, ...source };

/** For each type: a valid event, and one value too large for each limited field. */
const types = {
  pageview: {
    valid: { type: "pageview", id, startedAt: 1, path: "/a", isEntry: true, activeMs: 0, maxScrollPct: 40, docW: 1280, docH: 900.5, viewH: 600, ...source },
    oversized: { path: `/${"a".repeat(2048)}`, maxScrollPct: 101, activeMs: 86_400_001, docH: 1e7, referrerHost: "a".repeat(256), utmSource: "a".repeat(201) },
  },
  click: {
    valid: { type: "click", id, pageviewId: id, ts: 1, selector: "#tip", relX: 0, relY: 99.5, pageXPct: 50, pageY: 1200, isRage: false, isDead: true },
    oversized: { selector: "a".repeat(1001), relX: 100.1, relY: 101, pageXPct: 101, pageY: 1e7 },
  },
  move: {
    valid: { type: "move", pageviewId: id, cells: [3, 1, 60, 7] },
    oversized: { cells: Array(MAX_GRID_CELLS * 2 + 2).fill(1) },
  },
  custom: {
    valid: { type: "custom", id, pageviewId: id, ts: 1, name: "signup", source: "code", props: { plan: "free", seats: 2, trial: true } },
    oversized: {
      name: "a".repeat(65),
      props: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`key${i}`, i])),
    },
  },
};

for (const [type, { valid, oversized }] of Object.entries(types)) {
  test(`${type}: accepts a valid event and drops unknown fields`, () => {
    assert.deepEqual(parseEvent(valid), valid);
    assert.deepEqual(parseEvent({ ...valid, value: "secret" }), valid);
  });

  test(`${type}: refuses a missing or oversized field`, () => {
    for (const field of Object.keys(valid)) {
      const { [field as keyof typeof valid]: _, ...rest } = valid;
      assert.equal(parseEvent(rest), null, `without ${field}`);
    }
    for (const [field, value] of Object.entries(oversized)) {
      assert.equal(parseEvent({ ...valid, [field]: value }), null, `oversized ${field}`);
    }
  });
}

test("custom event properties are limited in number, size and type", () => {
  const withProps = (props: unknown) => parseEvent({ ...types.custom.valid, props });
  assert.ok(withProps(null));
  assert.ok(withProps({ text: "a".repeat(1000) }));
  // 1 KB is counted in bytes: this is 1,200 of them in 400 characters.
  for (const props of [{ text: "a".repeat(1100) }, { text: "가".repeat(400) }, { a: { b: 1 } }, { a: null }, { a: NaN }, [1], "a"]) {
    assert.equal(withProps(props), null, JSON.stringify(props).slice(0, 40));
  }
});

test("other wrong values are refused", () => {
  const { pageview, click, move, custom } = types;
  for (const event of [
    null, [], "pageview", {}, { type: "toString" }, { ...pageview.valid, type: "click" },
    { ...pageview.valid, id: id.toUpperCase() }, { ...pageview.valid, path: "a" }, { ...pageview.valid, startedAt: 1.5 },
    { ...pageview.valid, activeMs: -1 }, { ...pageview.valid, referrerHost: "search.example/?q=x" }, { ...click.valid, relX: "1" }, { ...click.valid, selector: "" },
    { ...move.valid, cells: [1] }, { ...move.valid, cells: [] }, { ...move.valid, cells: [1, 0.5] },
    { ...custom.valid, source: "other" }, { ...custom.valid, name: "" },
  ]) assert.equal(parseEvent(event), null, JSON.stringify(event));
});

test("a batch needs a site, a width, a valid session and 1 to 30 valid events", () => {
  const event = types.pageview.valid;
  const batch = { site: "sample-site", viewport: 1280, session, events: [event, types.click.valid] };
  assert.deepEqual(parseBatch({ ...batch, extra: 1, session: { ...session, extra: 1 } }), batch);
  for (const change of [
    { site: "No Such Key" }, { viewport: undefined }, { viewport: -1 }, { session: undefined }, { session: {} },
    { session: { ...session, visitorId: "x" } }, { session: { ...session, entryPath: undefined } },
    { events: [] }, { events: undefined }, { events: Array(31).fill(event) }, { events: [event, {}] },
  ]) assert.equal(parseBatch({ ...batch, ...change }), null, JSON.stringify(change).slice(0, 60));
});

test("without a session, a batch can only count page views", () => {
  const batch = { site: "sample-site", viewport: 1280, session: null, events: [types.pageview.valid] };
  assert.deepEqual(parseBatch(batch), batch);
  assert.equal(parseBatch({ ...batch, events: [types.pageview.valid, types.click.valid] }), null);
});

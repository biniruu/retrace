import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanAddresses } from "../../packages/shared/src/index.ts";
import { stringifyEvent } from "../../packages/tracker/src/scrub.ts";

test("query strings and fragments are cut from addresses in any text", () => {
  const cases: [string, string][] = [
    ["https://site.example/a?email=x@example.test#top", "https://site.example/a"],
    ["https://site.example/a#top", "https://site.example/a"],
    // Characters that would end an address inside a longer text.
    ["https://site.example/?name=(x)y'z;w", "https://site.example/"],
    ["See https://site.example/a?b=c for more", "See https://site.example/a for more"],
    ["https://a.example/1.png?w=1 1x, https://a.example/2.png?w=2 2x", "https://a.example/1.png 1x, https://a.example/2.png 2x"],
    ['a { background: url("https://a.example/b.png?(v)=3") } b { color: #fff }', 'a { background: url("https://a.example/b.png") } b { color: #fff }'],
    ["background:url(https://a.example/b.png?v=3);color:#fff", "background:url(https://a.example/b.png);color:#fff"],
    ["url('/b.png?v=3')", "url('/b.png')"],
    ['@import "https://a.example/css?family=X";', '@import "https://a.example/css";'],
  ];
  for (const [text, expected] of cases) assert.equal(cleanAddresses(text), expected, text);
});

test("text that is not an address is left alone", () => {
  for (const text of [
    "Is 1 + 1 = 2? #yes", "url(#gradient)", "color: #fff", "",
    `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cpath fill='#fff'/%3E")`,
  ]) assert.equal(cleanAddresses(text), text);
});

const element = (tagName: string, attributes: object) => ({ type: 2, tagName, attributes, childNodes: [], id: 1 });
const kept = (tagName: string, attributes: object) =>
  JSON.parse(stringifyEvent({ data: { node: { childNodes: [element(tagName, attributes)] } } })).data.node.childNodes[0].attributes;

test("addresses in attributes are cut, with or without a host", () => {
  assert.deepEqual(
    kept("form", { action: "/search?q=secret", formaction: "find.php?q=secret", href: "../a#secret", class: "a b" }),
    { action: "/search", formaction: "find.php", href: "../a", class: "a b" },
  );
  assert.deepEqual(kept("p", { title: "Really? a = b" }), { title: "Really? a = b" });
  assert.deepEqual(kept("use", { href: "#icon" }), { href: "#icon" });
  const image = { src: "data:image/svg+xml,%3C?xml%20version=%221.0%22" };
  assert.deepEqual(kept("img", image), image);
});

test("the page address and changed attributes are cut", () => {
  const event = { type: 4, data: { href: "https://site.example/a?email=x@example.test#top", width: 1 } };
  assert.deepEqual(JSON.parse(stringifyEvent(event)).data, { href: "https://site.example/a", width: 1 });
  const change = { type: 3, data: { source: 0, attributes: [{ id: 4, attributes: { action: "/a?b=secret", hidden: null } }] } };
  assert.deepEqual(JSON.parse(stringifyEvent(change)).data.attributes, [{ id: 4, attributes: { action: "/a", hidden: null } }]);
});

test("a field's value is masked even where rrweb left it", () => {
  for (const type of [undefined, "text", "email", "hidden", "file", "made-up"]) {
    assert.deepEqual(kept("input", { type, value: "secret" }).value, "******", type);
  }
  assert.equal(kept("textarea", { value: "secret" }).value, "******");
  assert.equal(kept("input", { type: "submit", value: "Send" }).value, "Send");
  assert.equal(kept("input", { type: "radio", value: "red" }).value, "red");
});

test("the event given to it is not changed, because rrweb keeps using it", () => {
  const event = { data: { node: element("input", { value: "secret", src: "https://a.example/?b" }) } };
  const copy = structuredClone(event);
  stringifyEvent(event);
  assert.deepEqual(event, copy);
});

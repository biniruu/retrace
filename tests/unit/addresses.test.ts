import assert from "node:assert/strict";
import { test } from "node:test";
import { cameFromInside, cleanAddresses, cleanPath, sourceOf } from "../../packages/shared/src/index.ts";

test("a page address is reduced to its path", () => {
  const cases: [string, string][] = [
    ["https://site.example", "/"],
    ["https://site.example/ferns/care", "/ferns/care"],
    ["https://site.example/?email=x@example.test#top", "/"],
    ["https://site.example/ferns?email=x@example.test", "/ferns"],
    ["https://site.example/ferns#x@example.test", "/ferns"],
    ["https://site.example/ferns#a?email=x@example.test", "/ferns"],
    ["https://site.example/ferns?a=1?b=2#c#d", "/ferns"],
    ["https://user:secret@site.example/ferns", "/ferns"],
    // An encoded "?" or "#" is part of the path.
    ["https://site.example/a%3Fb%23c", "/a%3Fb%23c"],
    ["https://site.example/고사리", "/%EA%B3%A0%EC%82%AC%EB%A6%AC"],
  ];
  for (const [address, path] of cases) assert.equal(cleanPath(address), path, address);
});

test("a very long path is cut to the length the server accepts", () => {
  assert.equal(cleanPath(`https://site.example/${"a".repeat(5000)}`).length, 2048);
});

test("allowed parameters stay in the path, and nothing else does", () => {
  const cases: [string, string][] = [
    ["/a?page=2&email=x", "/a?page=2"],
    ["/a?email=x&page=2&sort=up", "/a?page=2&sort=up"],
    // Repeated names are all kept, and encoded values stay as they were.
    ["/a?page=1&page=2&email=x&email=y", "/a?page=1&page=2"],
    ["/a?page=%26email%3Dx", "/a?page=%26email%3Dx"],
    // An encoded name is judged by what it means.
    ["/a?%70age=2&%65mail=x", "/a?%70age=2"],
    ["/a?pages=2&PAGE=2&page", "/a?page"],
    ["/a?utm_source=news&page=2", "/a?page=2"],
    ["/a?&&=x&page=2;email=x", "/a?page=2;email=x"],
    ["/a?email=x#page=2", "/a"],
  ];
  for (const [path, expected] of cases) {
    assert.equal(cleanPath(`https://site.example${path}`, ["page", "sort"]), expected, path);
  }
  assert.equal(cleanPath(`https://site.example/a?page=${"1".repeat(3000)}`, ["page"]), "/a");
});

test("an invalid address becomes the plain root", () => {
  for (const address of ["", "not an address", "https://", "/a?email=x"]) assert.equal(cleanPath(address), "/", address);
});

test("only the host of another site is kept from a referrer", () => {
  const page = "https://www.site.example/a";
  const cases: [string, string | null][] = [
    ["https://search.example/find?q=secret#x", "search.example"],
    ["https://user:secret@search.example:8080/", "search.example:8080"],
    ["https://www.site.example/b", null],
    ["https://site.example/b", null],
    ["https://blog.site.example/", "blog.site.example"],
    ["android-app://com.example.app/", null],
    ["", null],
    ["not an address", null],
  ];
  for (const [referrer, host] of cases) assert.equal(sourceOf(page, referrer).referrerHost, host, referrer);
  assert.deepEqual(cases.filter(([referrer]) => cameFromInside(page, referrer)).map(([referrer]) => referrer),
    ["https://www.site.example/b", "https://site.example/b"]);
});

test("campaign parameters are read from the page address", () => {
  assert.deepEqual(
    sourceOf("https://site.example/?utm_source=News%20Letter&utm_medium=email&utm_campaign=&utm_source=second&email=x", ""),
    { referrerHost: null, utmSource: "News Letter", utmMedium: "email", utmCampaign: null },
  );
  assert.equal(sourceOf(`https://site.example/?utm_source=${"a".repeat(500)}`, "").utmSource?.length, 200);
  assert.equal(sourceOf("not an address", "https://search.example/").utmSource, null);
});

test("inside recordings, campaign and allowed parameters are kept", () => {
  const image = "https://site.example/image?url=%2Fa.jpg&w=640&token=secret#x";
  assert.equal(cleanAddresses(image, ["url", "w"]), "https://site.example/image?url=%2Fa.jpg&w=640");
  assert.equal(cleanAddresses("https://site.example/?utm_source=news&email=x"), "https://site.example/?utm_source=news");
  assert.equal(cleanAddresses(`a { background: url("${image}") }`, ["w"]), 'a { background: url("https://site.example/image?w=640") }');
});

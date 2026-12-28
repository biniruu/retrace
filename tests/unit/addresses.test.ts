import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanPath } from "../../packages/shared/src/index.ts";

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

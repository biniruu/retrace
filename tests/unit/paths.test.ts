import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { isPathPattern, matchesPath, pathCondition } from "../../packages/shared/src/index.ts";

test("a pattern is a path with at most one wildcard", () => {
  for (const good of ["/", "/a?b=1", "/blog/*", "*", "*/end", "/a/*/b"]) assert.ok(isPathPattern(good), good);
  for (const bad of ["", "a", "/a*b*c", null, `/${"a".repeat(500)}`]) assert.ok(!isPathPattern(bad), String(bad));
});

test("paths match in the same way in JavaScript and in SQL", () => {
  const db = new DatabaseSync(":memory:");
  const cases: [pattern: string, path: string, expected: boolean][] = [
    ["/a", "/a", true], ["/a", "/A", false], ["/a", "/a/", false],
    ["/blog/*", "/blog/", true], ["/blog/*", "/blog/x/y", true], ["/blog/*", "/blog", false],
    ["*", "/", true], ["*/end", "/the/end", true], ["*/end", "/end/x", false],
    ["/a/*/b", "/a/x/b", true], ["/a/*/b", "/a/b", false], ["/ab*ba", "/aba", false],
    ["/50%_[x]*", "/50%_[x]y", true], ["/50%_[x]*", "/50aa[x]y", false], ["/é*", "/été", true], [`/${"a".repeat(99)}*`, `/${"a".repeat(120)}`, true],
  ];
  for (const [pattern, path, expected] of cases) {
    assert.equal(matchesPath(pattern, path), expected, `${pattern} on ${path}`);
    const { sql, values } = pathCondition("path", pattern);
    const row = db.prepare(`SELECT ${sql} AS found FROM (SELECT ? AS path)`).get(...values, path) as { found: number };
    assert.equal(Boolean(row.found), expected, `${pattern} on ${path}, in SQL`);
  }
});

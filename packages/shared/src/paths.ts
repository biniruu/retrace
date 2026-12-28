import type { Check } from "./check.ts";

/** A path, or one with a single `*` that stands for any text, as in `/blog/*`. */
export const isPathPattern: Check<string> = (value): value is string =>
  typeof value === "string" && /^[/*]/.test(value) && value.length <= 500 && value.split("*").length <= 2;

export function matchesPath(pattern: string, path: string): boolean {
  const [start, end] = pattern.split("*");
  if (end === undefined) return path === start;
  return path.length >= start.length + end.length && path.startsWith(start) && path.endsWith(end);
}

/**
 * The same rule as an SQL condition on a column, and its values. D1 allows at
 * most 50 bytes in a LIKE or GLOB pattern, so it uses neither.
 */
export function pathCondition(column: string, pattern: string): { sql: string; values: (string | number)[] } {
  const [start, end] = pattern.split("*");
  if (end === undefined) return { sql: `${column} = ?`, values: [start] };
  return {
    sql: `(length(${column}) >= length(?) + length(?) AND substr(${column}, 1, length(?)) = ?
      AND substr(${column}, length(${column}) - length(?) + 1) = ?)`,
    values: [start, end, start, start, end, end],
  };
}

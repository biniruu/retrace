// Small checks for data from outside. Each one is a type guard, and `shape`
// joins them into a parser that keeps known fields only.

export type Check<T> = (value: unknown) => value is T;

export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const isBoolean: Check<boolean> = (value) => typeof value === "boolean";

export const textUpTo = (max: number): Check<string> => (value): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

export const numberIn = (min: number, max: number): Check<number> => (value): value is number =>
  typeof value === "number" && value >= min && value <= max;

export const integerIn = (min: number, max: number): Check<number> => (value): value is number =>
  Number.isInteger(value) && numberIn(min, max)(value);

export const oneOf = <T extends string>(...allowed: T[]): Check<T> => (value): value is T => allowed.includes(value as T);

export const orNull = <T>(check: Check<T>): Check<T | null> => (value): value is T | null => value === null || check(value);

/** A parser that returns the listed fields and drops all others, or null if any listed field is wrong. */
export const shape = <T extends object>(fields: { [Name in keyof T]: Check<T[Name]> }) => (value: unknown): T | null => {
  if (!isObject(value)) return null;
  const result: Partial<T> = {};
  for (const name of Object.keys(fields) as (keyof T & string)[]) {
    const field = value[name];
    if (!fields[name](field)) return null;
    result[name] = field;
  }
  return result as T;
};

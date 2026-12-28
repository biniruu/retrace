import type { Check } from "./check.ts";

export const DAY_MS = 86_400_000;

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** A real date, as YYYY-MM-DD. */
export const isDay: Check<string> = (value): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && dayOf(Date.parse(value)) === value;

export const addDays = (day: string, count: number) => dayOf(Date.parse(day) + count * DAY_MS);

/** How many days there are from one to the other, counting both. */
export const countDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1;

/** The date somewhere at a moment. */
export const dayIn = (timezone: string, ms: number) => new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(ms);

/** Every moment that has one of these dates somewhere on Earth: from 14 hours ahead of UTC to 12 hours behind it. */
export const momentsAround = (from: string, to: string) => ({
  start: Date.parse(from) - 14 * 3_600_000,
  end: Date.parse(to) + DAY_MS + 12 * 3_600_000,
});

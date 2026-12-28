// What the tracker and the Workers agree on. It runs in browsers, Workers and
// Node, so it uses nothing that belongs to only one of them.
import { MAX_PATH_LENGTH } from "./addresses.ts";

export * from "./addresses.ts";
export * from "./replay.ts";

export const MAX_EVENTS_BYTES = 64 * 1024;
/** Each event is at least one statement, and D1 limits those per request. */
export const MAX_BATCH_EVENTS = 30;

/** One visit in one tab. Sent with every batch, so any batch can create it. */
export type Session = { id: string; startedAt: number; entryPath: string };

export type PageviewEvent = {
  type: "pageview";
  id: string;
  startedAt: number;
  path: string;
  isEntry: boolean;
};

export type TrackerEvent = PageviewEvent;

/** The body of `POST /v1/events`. `site` is the site's public key. */
export type EventBatch = { site: string; session: Session; events: TrackerEvent[] };

/** Session and page view IDs: 128 random bits as hex. */
export const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{32}$/.test(value);

export const isSiteKey = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-z-]{1,64}$/.test(value);

const isTime = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

/** A path as the tracker sends it: the query string and fragment are already gone. */
const isPath = (value: unknown): value is string =>
  typeof value === "string" && value.length <= MAX_PATH_LENGTH && /^\/[^?#]*$/.test(value);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function parseSession(value: unknown): Session | null {
  if (!isObject(value)) return null;
  const { id, startedAt, entryPath } = value;
  return isId(id) && isTime(startedAt) && isPath(entryPath) ? { id, startedAt, entryPath } : null;
}

function parseEvent(value: unknown): TrackerEvent | null {
  if (!isObject(value) || value.type !== "pageview") return null;
  const { id, startedAt, path, isEntry } = value;
  return isId(id) && isTime(startedAt) && isPath(path) && typeof isEntry === "boolean"
    ? { type: "pageview", id, startedAt, path, isEntry }
    : null;
}

/** A batch holding only known fields, or null if any part of it is not valid. */
export function parseBatch(value: unknown): EventBatch | null {
  if (!isObject(value) || !isSiteKey(value.site) || !Array.isArray(value.events)) return null;
  if (value.events.length === 0 || value.events.length > MAX_BATCH_EVENTS) return null;
  const session = parseSession(value.session);
  const events = value.events.map(parseEvent);
  if (!session || !events.every((event) => event !== null)) return null;
  return { site: value.site, session, events };
}

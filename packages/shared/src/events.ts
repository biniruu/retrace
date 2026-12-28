import { MAX_PATH_LENGTH } from "./addresses.ts";
import { type Check, integerIn, isBoolean, isObject, numberIn, oneOf, orNull, shape, textUpTo } from "./check.ts";

export const MAX_EVENTS_BYTES = 64 * 1024;
/** Each event is at least one statement, and D1 limits those per request. */
export const MAX_BATCH_EVENTS = 30;
export const MAX_SELECTOR_LENGTH = 1000;
export const MAX_EVENT_NAME_LENGTH = 64;
export const MAX_PROPS = 10;
export const MAX_PROPS_BYTES = 1024;

/** The movement grid: 50 columns across the page, in rows of 20 px. */
export const GRID_COLUMNS = 50;
export const GRID_ROW_PX = 20;
export const MAX_GRID_CELLS = 2000;

/** Where a visit came from. */
export type Source = {
  /** Only the host, and only if it is another site. */
  referrerHost: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
};

/** One visit in one tab. Sent with every batch, so any batch can create it. */
export type Session = Source & {
  id: string;
  startedAt: number;
  entryPath: string;
  /** Only after the visitor has accepted. */
  visitorId: string | null;
};

/** Sent again whenever its totals grow. The totals count from the start of the page view. */
export type PageviewEvent = Source & {
  type: "pageview";
  id: string;
  startedAt: number;
  path: string;
  isEntry: boolean;
  activeMs: number;
  maxScrollPct: number;
  docW: number;
  docH: number;
  viewH: number;
};

/** Never holds the element's text or value. */
export type ClickEvent = {
  type: "click";
  id: string;
  pageviewId: string;
  ts: number;
  selector: string;
  /** Position within the element, in percent of its size. */
  relX: number;
  relY: number;
  /** Position on the page: percent of its width, and pixels from its top. */
  pageXPct: number;
  pageY: number;
  isRage: boolean;
  isDead: boolean;
};

/** A page view's whole movement grid so far, as cell, count, cell, count and so on. */
export type MoveEvent = { type: "move"; pageviewId: string; cells: number[] };

export type Props = Record<string, string | number | boolean>;

export type CustomEvent = {
  type: "custom";
  id: string;
  pageviewId: string;
  ts: number;
  name: string;
  /** `code` for `retrace.track()`, `click` for a click event set up in the dashboard. */
  source: "code" | "click";
  props: Props | null;
};

export type TrackerEvent = PageviewEvent | ClickEvent | MoveEvent | CustomEvent;

/**
 * The body of `POST /v1/events`. `site` is the site's public key and `viewport`
 * the window's width. Without a session, it is an anonymous page count.
 */
export type EventBatch = { site: string; viewport: number; session: Session | null; events: TrackerEvent[] };

/** Session, page view, visitor and event IDs: 128 random bits as hex. */
export const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{32}$/.test(value);

export const isSiteKey = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-z-]{1,64}$/.test(value);

export const isEventName: Check<string> = textUpTo(MAX_EVENT_NAME_LENGTH);

export const isProps = (value: unknown): value is Props => {
  if (!isObject(value)) return false;
  const entries = Object.values(value);
  return (
    entries.length <= MAX_PROPS &&
    entries.every((entry) => typeof entry === "string" || typeof entry === "boolean" || Number.isFinite(entry)) &&
    new TextEncoder().encode(JSON.stringify(value)).byteLength <= MAX_PROPS_BYTES
  );
};

const isTime = integerIn(1, Number.MAX_SAFE_INTEGER);
const isPercent = numberIn(0, 100);
const isPixels = numberIn(0, 1_000_000);

/** The ingest Worker cleans it again, with the site's own allowed parameters. */
const isPath = (value: unknown): value is string =>
  typeof value === "string" && value.length <= MAX_PATH_LENGTH && value.startsWith("/");

const isCells = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length > 0 && value.length % 2 === 0 && value.length <= MAX_GRID_CELLS * 2 &&
  value.every(integerIn(0, 10_000_000));

/** A host and nothing more: no path, query string or name before an "@". */
const isHost = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 255 && /^[^\s/?#@]+$/.test(value);

const source = {
  referrerHost: orNull(isHost),
  utmSource: orNull(textUpTo(200)),
  utmMedium: orNull(textUpTo(200)),
  utmCampaign: orNull(textUpTo(200)),
};

const parseSession = shape<Session>({
  id: isId, startedAt: isTime, entryPath: isPath, visitorId: orNull(isId), ...source,
});

const parsers: { [Type in TrackerEvent["type"]]: (value: unknown) => Extract<TrackerEvent, { type: Type }> | null } = {
  pageview: shape<PageviewEvent>({
    type: oneOf("pageview"), id: isId, startedAt: isTime, path: isPath, isEntry: isBoolean,
    activeMs: integerIn(0, 86_400_000), maxScrollPct: integerIn(0, 100), docW: isPixels, docH: isPixels, viewH: isPixels, ...source,
  }),
  click: shape<ClickEvent>({
    type: oneOf("click"), id: isId, pageviewId: isId, ts: isTime, selector: textUpTo(MAX_SELECTOR_LENGTH),
    relX: isPercent, relY: isPercent, pageXPct: isPercent, pageY: isPixels, isRage: isBoolean, isDead: isBoolean,
  }),
  move: shape<MoveEvent>({ type: oneOf("move"), pageviewId: isId, cells: isCells }),
  custom: shape<CustomEvent>({
    type: oneOf("custom"), id: isId, pageviewId: isId, ts: isTime, name: isEventName,
    source: oneOf("code", "click"), props: orNull(isProps),
  }),
};

export const parseEvent = (value: unknown): TrackerEvent | null => {
  const type = isObject(value) ? value.type : null;
  return typeof type === "string" && Object.hasOwn(parsers, type) ? parsers[type as TrackerEvent["type"]](value) : null;
};

/** A batch holding only known fields, or null if any part of it is not valid. */
export function parseBatch(value: unknown): EventBatch | null {
  if (!isObject(value) || !isSiteKey(value.site) || !isPixels(value.viewport) || !Array.isArray(value.events)) return null;
  if (value.events.length === 0 || value.events.length > MAX_BATCH_EVENTS) return null;
  const session = value.session === null ? null : parseSession(value.session);
  if (session === null && value.session !== null) return null;
  const events = value.events.map(parseEvent);
  if (!events.every((event) => event !== null)) return null;
  // Everything but a plain page count belongs to a session.
  if (session === null && events.some((event) => event.type !== "pageview")) return null;
  return { site: value.site, viewport: value.viewport, session, events };
}

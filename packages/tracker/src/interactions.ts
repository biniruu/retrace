import {
  type ClickEvent, type ClickEventRule, type CustomEvent, GRID_COLUMNS, GRID_ROW_PX, isEventName, isProps, MAX_GRID_CELLS,
  rageDetector,
} from "@retrace/shared";
import { BANNER_TAG } from "./banner.ts";
import { watchForDead } from "./dead.ts";
import { safely } from "./safely.ts";
import { selectorOf } from "./selector.ts";
import { newId } from "./session.ts";

/** An event before it is known which page view it belongs to. */
export type NewEvent = Omit<ClickEvent, "pageviewId"> | Omit<CustomEvent, "pageviewId">;

const MOVE_EVERY_MS = 100;

const percent = (part: number, whole: number) =>
  whole > 0 ? Math.round(Math.min(100, Math.max(0, (part / whole) * 100)) * 100) / 100 : 0;

/** A custom event, or null if its name or properties are not allowed. */
export function customEvent(name: unknown, props: unknown, source: CustomEvent["source"]): NewEvent | null {
  if (!isEventName(name) || (props != null && !isProps(props))) return null;
  // Copied now, because the page may change its object before it is sent.
  return { type: "custom", id: newId(), ts: Date.now(), name, source, props: props == null ? null : { ...props } };
}

function clickOn(target: Element, event: MouseEvent, isRageAt: ReturnType<typeof rageDetector>): NewEvent {
  const box = target.getBoundingClientRect();
  // A click made with the keyboard has no position: use the middle.
  const isPointer = event.detail > 0;
  const x = isPointer ? event.clientX : box.left + box.width / 2;
  const y = isPointer ? event.clientY : box.top + box.height / 2;
  const ts = Date.now();
  return {
    type: "click", id: newId(), ts, selector: selectorOf(target),
    relX: percent(x - box.left, box.width), relY: percent(y - box.top, box.height),
    pageXPct: percent(x + window.scrollX, document.documentElement.scrollWidth),
    pageY: Math.max(0, Math.round(y + window.scrollY)), 
    // Holding a key down is no rage.
    isRage: isPointer && isRageAt({ x, y, ts }), isDead: false,
  };
}

/** Report clicks, and the click events they match, to `add`. */
export function watchClicks(rules: ClickEventRule[], add: (event: NewEvent) => void, signal: AbortSignal) {
  const isRageAt = rageDetector();
  window.addEventListener("click", safely((event: MouseEvent) => {
    const { target } = event;
    if (!(target instanceof Element) || target.localName === BANNER_TAG) return;
    const click = clickOn(target, event, isRageAt);
    add(click);
    // Known only later, when the click may have been sent. The server joins the two.
    safely(watchForDead)(target, signal, () => add({ ...click, isDead: true } as NewEvent));
    for (const rule of rules) {
      safely(() => {
        const matched = target.closest(rule.selector) && customEvent(rule.name, null, "click");
        if (matched) add(matched);
      })();
    }
  }), { signal, capture: true });
}

/** Count where the mouse has been, in a grid over the whole page. Returns cell, count, cell, count and so on. */
export function watchMovement(signal: AbortSignal): () => number[] {
  const counts = new Map<number, number>();
  let last = -Infinity;
  window.addEventListener("pointermove", safely((event: PointerEvent) => {
    if (event.pointerType === "touch" || event.timeStamp - last < MOVE_EVERY_MS) return;
    last = event.timeStamp;
    const across = (event.clientX + window.scrollX) / document.documentElement.scrollWidth;
    const column = Math.min(GRID_COLUMNS - 1, Math.max(0, Math.floor(across * GRID_COLUMNS)));
    const row = Math.max(0, Math.floor((event.clientY + window.scrollY) / GRID_ROW_PX));
    const cell = row * GRID_COLUMNS + column;
    const count = counts.get(cell);
    if (count === undefined && counts.size >= MAX_GRID_CELLS) return;
    counts.set(cell, (count ?? 0) + 1);
  }), { signal, capture: true, passive: true });
  return () => [...counts].flat();
}

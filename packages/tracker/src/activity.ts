import { ACTIVE_AFTER_INPUT_MS } from "@retrace/shared";

const INPUTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchmove", "scroll"];

/** Call `react` when the visitor does something. Boxes that scroll by themselves do not count. */
export function onInput(react: (event: Event) => void, signal: AbortSignal) {
  for (const type of INPUTS) {
    window.addEventListener(type, (event) => {
      if (type !== "scroll" || event.target === document) react(event);
    }, { signal, capture: true, passive: true });
  }
}

/** Measure one page view: its active time, how far down it was seen, and its size. */
export function measurePage(signal: AbortSignal) {
  let lastInput = Date.now();
  let lastMark = lastInput;
  let visible = document.visibilityState === "visible";
  let activeMs = 0;
  let maxScrollPct = 0;
  let docW = 0;
  let docH = 0;
  let viewH = 0;

  /** Count the time since the last call, up to the point where the visitor went quiet. */
  function countTime() {
    const now = Date.now();
    if (visible) activeMs += Math.max(0, Math.min(now, lastInput + ACTIVE_AFTER_INPUT_MS) - lastMark);
    lastMark = now;
  }

  function measure() {
    const { scrollWidth, scrollHeight } = document.documentElement;
    docW = Math.max(docW, scrollWidth);
    docH = Math.max(docH, scrollHeight);
    viewH ||= window.innerHeight;
    const seen = Math.round(((window.scrollY + window.innerHeight) / scrollHeight) * 100);
    maxScrollPct = Math.max(maxScrollPct, Math.min(100, seen) || 0);
  }

  document.addEventListener("visibilitychange", () => {
    countTime();
    visible = document.visibilityState === "visible";
  }, { signal });
  document.addEventListener("scroll", measure, { signal, passive: true });

  return {
    lastInput: () => lastInput,
    input() {
      countTime();
      lastInput = Date.now();
    },
    totals() {
      countTime();
      measure();
      return { activeMs: Math.round(activeMs), maxScrollPct, docW, docH, viewH };
    },
  };
}

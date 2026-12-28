// Frustration signals: SPEC.md section 4. Tune the thresholds here.

/** This many clicks, this close together, are a rage click. */
export const RAGE_CLICKS = 4;
export const RAGE_MS = 2000;
export const RAGE_PX = 30;
/** A click on something that looks interactive is dead if nothing happens for this long. */
export const DEAD_MS = 1000;
/** Going back after less active time than this is a quick back. */
export const QUICK_BACK_MS = 7000;

type Point = { x: number; y: number; ts: number };

/**
 * Returns a function to call with each click, in order. It answers true for the
 * click that completes a burst, so that each burst counts once however long it is.
 */
export function rageDetector(): (click: Point) => boolean {
  let burst: Point[] = [];
  let isReported = false;
  return (click) => {
    burst = burst.filter(({ x, y, ts }) => click.ts - ts <= RAGE_MS && Math.hypot(click.x - x, click.y - y) <= RAGE_PX);
    if (burst.length === 0) isReported = false;
    burst.push(click);
    if (isReported || burst.length < RAGE_CLICKS) return false;
    isReported = true;
    return true;
  };
}

/** The page views, in order of time, with which a visitor quickly went back to the page before the last. */
export const quickBacks = <View extends { path: string; activeMs: number }>(views: View[]): View[] =>
  views.filter((view, i) =>
    i >= 2 && views[i - 2].path === view.path && views[i - 1].path !== view.path && views[i - 1].activeMs < QUICK_BACK_MS);

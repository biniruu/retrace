/** Set when the dashboard is built: see vite.config.ts. */
declare const __DEMO_NOW__: number | null;

/** The moment at which the demo stands still, or null in the real dashboard. */
export const DEMO_NOW = __DEMO_NOW__;

/** The time, for everything in the dashboard: nothing else may read the clock. */
export const now = () => DEMO_NOW ?? Date.now();

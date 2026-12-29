/** How many page views got to a depth of the page, in percent, and no further. */
export type Depth = { pct: number; views: number };

/** The share of page views that reached a depth, from 0 to 1. */
export function shareReaching(depths: Depth[], pct: number): number {
  const total = depths.reduce((sum, { views }) => sum + views, 0);
  const reached = depths.reduce((sum, depth) => (depth.pct >= pct ? sum + depth.views : sum), 0);
  return total === 0 ? 0 : reached / total;
}

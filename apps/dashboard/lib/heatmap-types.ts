import type { Depth } from "@retrace/shared";

export type HeatmapPage = { path: string; device: string; views: number };

/** Clicks at about the same place in the same element. */
export type ClickGroup = {
  selector: string; clicks: number; rage: number; dead: number;
  /** Percent of the element's size. */
  relX: number; relY: number;
  /** Percent of the page's width, and pixels from its top. */
  pageXPct: number; pageY: number;
};

export type Heatmap = {
  /** Page views in the range, without anonymous counts. */
  views: number;
  /** The average share of the page that is seen without scrolling, in percent. */
  firstScreenPct: number | null;
  snapshot: { sessionId: string; pageviewId: string } | null;
  clicks?: { groups: ClickGroup[]; total: number };
  moves?: { cells: { cell: number; samples: number }[]; views: number };
  depths?: Depth[];
};

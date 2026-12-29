export type Totals = {
  views: number;
  /** Sessions and anonymous entry page views. */
  visits: number;
  anonymous: number;
  sessions: number;
  /** Distinct visitor IDs. Only visitors who agreed have one. */
  visitors: number;
  /** Sessions with a visitor ID, and those of them that return. */
  identified: number;
  returning: number;
  bounces: number;
  /** Per session. Null without sessions. */
  medianActiveMs: number | null;
};

export type Day = { day: string; visits: number; views: number };

export const TABLES = ["pages", "entries", "referrers", "campaigns", "countries", "devices", "browsers"] as const;
export type Table = (typeof TABLES)[number];
/** A null name means that there is none, or that it is not known. */
export type TableRow = { name: string | null; count: number };

export type Stats = {
  current: Totals;
  /** The same number of days just before. */
  previous: Totals;
  days: Day[];
  /** Page views for `pages`, and visits for the others. */
  tables: Record<Table, TableRow[]>;
};

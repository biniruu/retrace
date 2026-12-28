// Apart from sessions.ts, so that code without Cloudflare can use them.

export type SessionRow = {
  id: string; startedAt: number; country: string | null; device: string | null; entryPath: string; referrer: string | null;
  isReturning: number; pageviews: number; activeMs: number; rage: number; dead: number; quick: number; chunks: number;
};

export type Chunk = { pageviewId: string; seq: number };

export type PageView = { id: string; path: string; startedAt: number; activeMs: number };
export type SessionDetails = {
  session: SessionRow & { lastSeenAt: number; browser: string | null; os: string | null; visitorId: string | null };
  pageviews: PageView[];
  /** Only rage and dead clicks. */
  clicks: { ts: number; selector: string; isRage: number; isDead: number }[];
  /** Custom and click events. `props` is JSON. */
  events: { ts: number; name: string; props: string | null }[];
  chunks: Chunk[];
};

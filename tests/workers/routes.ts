import { newId } from "../harness.ts";

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
/** Query parameters for one site and the last 30 days, wherever it is. */
export const recent = (site = "sample") => `site=${site}&from=${inDays(-30)}&to=${inDays(1)}`;

export const PAGES = ["/", "/recordings", "/heatmaps", "/events", "/funnels", "/sites", "/replay"];

const none = newId();
/** Every route of the API: what a good request gets, and one with bad input. */
export const ROUTES: { file: string; method: string; path: string; status: number; bad?: { path?: string; body?: unknown } }[] = [
  { file: "sites", method: "GET", path: "/api/sites", status: 200 },
  { file: "sites", method: "POST", path: "/api/sites", status: 400, bad: { body: { key: "Not a key" } } },
  { file: "sites/[id]", method: "PUT", path: "/api/sites/none", status: 400, bad: { body: { settings: { name: "" } } } },
  { file: "heatmap", method: "GET", path: `/api/heatmap?${recent()}&path=/&device=desktop&view=clicks`, status: 200, bad: { path: `/api/heatmap?${recent()}&path=/&device=desktop&view=x` } },
  { file: "heatmap/pages", method: "GET", path: `/api/heatmap/pages?${recent()}`, status: 200, bad: { path: "/api/heatmap/pages?site=sample" } },
  { file: "events", method: "GET", path: `/api/events?${recent()}`, status: 200, bad: { path: "/api/events?site=sample&from=x&to=y" } },
  { file: "click-events", method: "GET", path: "/api/click-events?site=sample", status: 200, bad: { path: "/api/click-events" } },
  { file: "click-events", method: "POST", path: "/api/click-events?site=sample", status: 400, bad: { body: { name: "Buy", selector: "" } } },
  { file: "click-events/[id]", method: "DELETE", path: `/api/click-events/${none}`, status: 404 },
  { file: "funnels", method: "GET", path: "/api/funnels?site=sample", status: 200, bad: { path: "/api/funnels" } },
  { file: "funnels", method: "POST", path: "/api/funnels?site=sample", status: 400, bad: { body: { name: "Buy", steps: [] } } },
  { file: "funnels/[id]", method: "GET", path: `/api/funnels/${none}?${recent()}`, status: 404, bad: { path: `/api/funnels/${none}` } },
  { file: "funnels/[id]", method: "PUT", path: `/api/funnels/${none}`, status: 400, bad: { body: { name: "Buy", steps: [{ type: "page" }] } } },
  { file: "funnels/[id]", method: "DELETE", path: `/api/funnels/${none}`, status: 404 },
  { file: "stats", method: "GET", path: `/api/stats?${recent()}`, status: 200, bad: { path: "/api/stats?site=sample&from=2026-01-02&to=2026-01-01" } },
  { file: "usage", method: "GET", path: "/api/usage", status: 200 },
  { file: "sessions", method: "GET", path: `/api/sessions?${recent()}`, status: 200, bad: { path: "/api/sessions?site=sample&from=2026-02-30&to=2026-03-01" } },
  { file: "sessions/[id]", method: "GET", path: `/api/sessions/${none}`, status: 404 },
  { file: "sessions/[id]", method: "DELETE", path: `/api/sessions/${none}`, status: 404 },
  { file: "sessions/[id]/neighbors", method: "GET", path: `/api/sessions/${none}/neighbors?${recent()}`, status: 404, bad: { path: `/api/sessions/${none}/neighbors` } },
  { file: "visitors/[id]", method: "DELETE", path: `/api/visitors/${none}`, status: 200 },
  { file: "sessions/[id]/chunks/[pageviewId]/[seq]", method: "GET", path: `/api/sessions/${none}/chunks/${none}/0`, status: 404 },
];
export const isChange = (method: string) => method !== "GET";

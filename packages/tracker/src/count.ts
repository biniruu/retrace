import { cameFromInside, cleanPath, type EventBatch, sourceOf } from "@retrace/shared";
import { post } from "./post.ts";
import type { Place } from "./visit.ts";

/** Count this page view and nothing else: no session, no visitor, and nothing stored on the device. */
export function countPage({ host, site, config }: Place, pageviewId: string) {
  const batch: EventBatch = {
    site, viewport: window.innerWidth, session: null,
    events: [{
      type: "pageview", id: pageviewId, startedAt: Date.now(), path: cleanPath(location.href, config.allowedParams),
      isEntry: !cameFromInside(location.href, document.referrer), activeMs: 0, maxScrollPct: 0, docW: 0, docH: 0, viewH: 0,
      ...sourceOf(location.href, document.referrer),
    }],
  };
  return post(`${host}/v1/events`, JSON.stringify(batch), () => false, true);
}

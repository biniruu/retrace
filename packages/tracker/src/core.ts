import { cleanPath, type EventBatch, sourceOf } from "@retrace/shared";
import { newId, openSession } from "./session.ts";

/** File name of the built recorder, filled in by build.ts. */
declare const RECORDER_FILE: string;

/** Send a batch of events. True once the server has accepted it. */
async function sendEvents(host: string, batch: EventBatch): Promise<boolean> {
  const res = await fetch(`${host}/v1/events`, {
    method: "POST",
    // Sent as text/plain, which needs no CORS preflight.
    body: JSON.stringify(batch),
    keepalive: true,
    credentials: "omit",
    // Even where the page's own policy would send its full address.
    referrerPolicy: "strict-origin",
  });
  return res.ok;
}

async function start(script: HTMLScriptElement) {
  const site = script.dataset.site;
  if (!site) return;
  const host = new URL(script.src).origin;
  const { session, isNew } = openSession();
  const pageviewId = newId();
  const accepted = await sendEvents(host, {
    site,
    viewport: innerWidth,
    session,
    events: [{
      type: "pageview", id: pageviewId, startedAt: Date.now(), path: cleanPath(location.href), isEntry: isNew,
      activeMs: 0, maxScrollPct: 0, docW: 0, docH: 0, ...sourceOf(location.href, document.referrer),
    }],
  });
  // The server accepts chunks only for a session it already knows.
  if (!accepted) return;
  const recorder: typeof import("./recorder.ts") = await import(/* @vite-ignore */ `${host}/${RECORDER_FILE}`);
  recorder.startRecorder(`${host}/v1/replay/${site}/${session.id}/${pageviewId}`);
}

// Whatever goes wrong here must never reach the page it runs on.
const script = document.currentScript;
if (script instanceof HTMLScriptElement) start(script).catch(() => {});

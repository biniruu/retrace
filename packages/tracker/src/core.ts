import { cleanPath, type EventBatch } from "@retrace/shared";
import { newId, openSession } from "./session.ts";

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
  const { session, isNew } = openSession();
  await sendEvents(new URL(script.src).origin, {
    site,
    session,
    events: [{
      type: "pageview", id: newId(), startedAt: Date.now(), path: cleanPath(location.href), isEntry: isNew,
    }],
  });
}

// Whatever goes wrong here must never reach the page it runs on.
const script = document.currentScript;
if (script instanceof HTMLScriptElement) start(script).catch(() => {});

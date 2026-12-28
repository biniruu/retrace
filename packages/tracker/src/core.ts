import type { Props, SiteConfig } from "@retrace/shared";
import { customEvent, type NewEvent } from "./interactions.ts";
import { safely } from "./safely.ts";
import { openSession } from "./session.ts";
import { startVisit, type Visit } from "./visit.ts";

const MAX_EARLY_EVENTS = 30;
let visit: Visit | undefined;
/** Events that the page tracked before the config had arrived. */
let early: NewEvent[] | undefined = [];

function track(name: string, props?: Props) {
  const event = customEvent(name, props, "code");
  if (!event) console.warn("retrace: this event was not sent, because its name or properties are not allowed", name);
  else if (visit) visit.add(event);
  else if (early && early.length < MAX_EARLY_EVENTS) early.push(event);
}

async function start(script: HTMLScriptElement) {
  const { site } = script.dataset;
  // A page inside another page shares its tab's storage, and would be counted twice.
  if (!site || navigator.webdriver || window !== window.top) return;
  const host = new URL(script.src).origin;
  const res = await fetch(`${host}/v1/config/${site}`, { credentials: "omit", referrerPolicy: "strict-origin" });
  if (!res.ok) return;
  const config: SiteConfig = await res.json();

  const begin = () => {
    visit?.stop();
    const { session, isNew } = openSession(config.allowedParams);
    visit = startVisit({ host, site, config }, session, isNew, begin);
  };
  // The back button can bring back this same page, still loaded. That is a new page view.
  window.addEventListener("pageshow", safely((event: PageTransitionEvent) => { if (event.persisted) begin(); }));
  begin();
  early?.forEach((event) => visit?.add(event));
}

// Always there, so that a page can call it without checking what is allowed.
Object.defineProperty(window, "retrace", { value: Object.freeze({ track: safely(track) }), configurable: true, enumerable: true });

const script = document.currentScript;
if (script instanceof HTMLScriptElement) safely(() => start(script).finally(() => { early = undefined; }))();

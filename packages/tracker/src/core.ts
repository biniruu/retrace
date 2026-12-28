import type { Props, SiteConfig } from "@retrace/shared";
import { showBanner } from "./banner.ts";
import { CHOICE_KEY, readChoice, rulesFor, saveChoice, saveToForget, sessionsToForget, visitorId } from "./consent.ts";
import { countPage } from "./count.ts";
import { customEvent, type NewEvent } from "./interactions.ts";
import { post } from "./post.ts";
import { safely } from "./safely.ts";
import { clearSession, newId, openSession } from "./session.ts";
import { type Place, startVisit, type Visit } from "./visit.ts";

const MAX_EARLY_EVENTS = 30;
// A browser setting that asks sites not to sell or share data.
const privacyControl = (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true;

let visit: Visit | undefined;
/** Events that the page tracked before the config had arrived. */
let early: NewEvent[] | undefined = [];
/** Bring what is collected into line with the visitor's choice. Missing until the config has arrived. */
let update: ((openBanner?: boolean) => void) | undefined;

function track(name: string, props?: Props) {
  const event = customEvent(name, props, "code");
  if (!event) console.warn("retrace: this event was not sent, because its name or properties are not allowed", name);
  else if (visit) visit.add(event);
  else if (early && early.length < MAX_EARLY_EVENTS) early.push(event);
}

function choose(choice: "accept" | "decline") {
  if (privacyControl) return;
  saveChoice(choice);
  update?.();
}

/** Ask the server to delete sessions, and remember them until it has. `settled` is when nothing of them is on its way. */
async function forget({ host, site }: Place, ids: string[], settled?: Promise<unknown> | null) {
  if (ids.length === 0) return;
  saveToForget([...new Set([...sessionsToForget(), ...ids])]);
  const ask = (id: string) => post(`${host}/v1/forget`, JSON.stringify({ site, session: id }), () => false, true);
  // At once, in case the page closes, and again if something could have arrived after that.
  let outcomes = await Promise.all(ids.map(ask));
  if (settled) {
    await settled;
    outcomes = await Promise.all(ids.map(ask));
  }
  const done = ids.filter((_, i) => outcomes[i] !== "failed");
  saveToForget(sessionsToForget().filter((id) => !done.includes(id)));
}

async function start(script: HTMLScriptElement) {
  const { site } = script.dataset;
  // A page inside another page shares its tab's storage, and would be counted twice.
  if (!site || navigator.webdriver || window !== window.top) return;
  const host = new URL(script.src).origin;
  const res = await fetch(`${host}/v1/config/${site}`, { credentials: "omit", referrerPolicy: "strict-origin" });
  if (!res.ok) return;
  const config: SiteConfig = await res.json();
  const place = { host, site, config };

  /** This page view's ID, which stays the same if it is first counted and then followed. */
  let pageviewId = newId();
  let isCounted = false;
  let hideBanner: (() => void) | undefined;

  function nextPageview() {
    visit?.stop();
    visit = undefined;
    pageviewId = newId();
    isCounted = false;
    update!();
  }

  update = (openBanner = false) => {
    const rules = rulesFor(config.consentMode, readChoice(), privacyControl);
    if (rules.collect === "everything") {
      const visitor = rules.visitorId ? visitorId() : null;
      if (visit) visit.identify(visitor);
      else visit = startVisit(place, openSession(config.allowedParams, visitor), pageviewId, nextPageview);
    } else if (visit) {
      const { sessionId } = visit;
      const settled = visit.stop();
      visit = undefined;
      clearSession();
      // The deleted page view's ID must not come back.
      pageviewId = newId();
      safely(forget)(place, [sessionId], settled);
    }
    if (rules.collect === "counts" && !isCounted) {
      isCounted = true;
      safely(countPage)(place, pageviewId);
    }

    hideBanner?.();
    hideBanner = undefined;
    if (rules.showBanner || (openBanner && !privacyControl)) {
      hideBanner = showBanner(config.banner, openBanner, safely(choose));
    }
  };

  // The back button can bring back this same page, still loaded. That is a new page view.
  window.addEventListener("pageshow", safely((event: PageTransitionEvent) => { if (event.persisted) nextPageview(); }));
  // The choice was made in another tab.
  window.addEventListener("storage", safely((event: StorageEvent) => { if (event.key === CHOICE_KEY) update?.(); }));
  safely(forget)(place, sessionsToForget());
  update();
  early?.forEach((event) => visit?.add(event));
}

// Always there, so that a page can call it without checking what is allowed.
Object.defineProperty(window, "retrace", {
  value: Object.freeze({
    track: safely(track),
    consent: Object.freeze({
      accept: safely(() => choose("accept")),
      decline: safely(() => choose("decline")),
      open: safely(() => update?.(true)),
    }),
  }),
  configurable: true,
  enumerable: true,
});

const script = document.currentScript;
if (script instanceof HTMLScriptElement) safely(() => start(script).finally(() => { early = undefined; }))();

import { DEAD_MS } from "@retrace/shared";
import { safely } from "./safely.ts";

const INTERACTIVE = "a[href], button, summary, [role='button'], input:is([type='button'], [type='submit'], [type='reset'], [type='image'])";
/**
 * Any of these is an answer to a click. `beforeunload` comes at once when the
 * next page is slow, and `blur` when something opens outside the page.
 */
const ANSWERS = ["scroll", "focusin", "input", "change", "submit", "beforeunload", "pagehide", "blur", "visibilitychange"];

/** A link whose effect the page cannot see, such as a download, a new tab or an email address. */
const leadsElsewhere = (link: HTMLAnchorElement | null) =>
  link !== null && (link.matches("[download], [target]:not([target='_self' i])") || !/^(https?|javascript):$/.test(link.protocol));

const looksInteractive = (target: Element) =>
  target.closest(INTERACTIVE) !== null || getComputedStyle(target).cursor === "pointer";

/** Call `onDead` if a click on something that looks interactive has no effect that a visitor could notice. */
export function watchForDead(target: Element, signal: AbortSignal, onDead: () => void) {
  if (!looksInteractive(target) || leadsElsewhere(target.closest("a[href]"))) return;

  const done = new AbortController();
  const observer = new MutationObserver(() => done.abort());
  const timer = setTimeout(safely(() => {
    done.abort();
    onDead();
  }), DEAD_MS);
  done.signal.addEventListener("abort", () => {
    observer.disconnect();
    clearTimeout(timer);
  });
  signal.addEventListener("abort", () => done.abort(), { signal: done.signal });
  // The page itself, and not our banner beside it.
  observer.observe(document.body, { childList: true, attributes: true, characterData: true, subtree: true });
  for (const name of ANSWERS) window.addEventListener(name, () => done.abort(), { signal: done.signal, capture: true, passive: true });
}

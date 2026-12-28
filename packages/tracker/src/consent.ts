import type { ConsentMode } from "@retrace/shared";
import { newId } from "./session.ts";

/** What the visitor has chosen, or null before a choice. */
export type Choice = "accept" | "decline" | null;

export type Rules = {
  /** `counts` is anonymous page counts, which store nothing on the device. */
  collect: "everything" | "counts" | "nothing";
  visitorId: boolean;
  showBanner: boolean;
};

const NOTHING: Rules = { collect: "nothing", visitorId: false, showBanner: false };

/** The table in SPEC.md section 5. Global Privacy Control counts as a decline, whatever was chosen before. */
export function rulesFor(mode: ConsentMode, choice: Choice, privacyControl: boolean): Rules {
  if (choice === "accept" && !privacyControl) return { collect: "everything", visitorId: true, showBanner: false };
  const isUndecided = choice === null && !privacyControl;
  if (mode === "split") return { collect: "counts", visitorId: false, showBanner: isUndecided };
  if (!isUndecided) return NOTHING;
  return { collect: mode === "record" ? "everything" : "nothing", visitorId: false, showBanner: true };
}

export const CHOICE_KEY = "retrace-choice";
const VISITOR_KEY = "retrace-visitor";
const FORGET_KEY = "retrace-forget";

export function readChoice(): Choice {
  const choice = localStorage.getItem(CHOICE_KEY);
  return choice === "accept" || choice === "decline" ? choice : null;
}

export function saveChoice(choice: "accept" | "decline") {
  localStorage.setItem(CHOICE_KEY, choice);
  if (choice === "decline") localStorage.removeItem(VISITOR_KEY);
}

/** This browser's ID on this site. Call it only after the visitor has accepted. A new one is made after 12 months. */
export function visitorId(): string {
  const now = new Date();
  const saved: { id: string; until: number } | null = JSON.parse(localStorage.getItem(VISITOR_KEY) ?? "null");
  if (saved && saved.until > now.getTime()) return saved.id;
  const id = newId();
  localStorage.setItem(VISITOR_KEY, JSON.stringify({ id, until: now.setFullYear(now.getFullYear() + 1) }));
  return id;
}

/** Sessions that the server has still to delete. Kept until it has, in case the page closes first. */
export const sessionsToForget = (): string[] => JSON.parse(localStorage.getItem(FORGET_KEY) ?? "[]");

export function saveToForget(ids: string[]) {
  if (ids.length > 0) localStorage.setItem(FORGET_KEY, JSON.stringify(ids));
  else localStorage.removeItem(FORGET_KEY);
}

import { cleanPath, type Session, sourceOf } from "@retrace/shared";

const KEY = "retrace";

/** A session or page view ID: 128 random bits as hex. */
export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** This tab's session, and whether this page started it. */
export function openSession(): { session: Session; isNew: boolean } {
  const saved = sessionStorage.getItem(KEY);
  if (saved) return { session: JSON.parse(saved), isNew: false };
  const session: Session = {
    id: newId(), startedAt: Date.now(), entryPath: cleanPath(location.href), visitorId: null,
    ...sourceOf(location.href, document.referrer),
  };
  sessionStorage.setItem(KEY, JSON.stringify(session));
  return { session, isNew: true };
}

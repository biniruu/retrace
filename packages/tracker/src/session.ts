import { cleanPath, type Session, SESSION_IDLE_MS, sourceOf } from "@retrace/shared";

const KEY = "retrace-session";

/**
 * What this tab remembers. `isOpen` is true while a page is using it. A new or
 * duplicated tab can start with a copy of another tab's storage: the copy says
 * that it is in use, so the new tab starts its own session.
 */
type Saved = { session: Session; lastActive: number; isOpen: boolean };

/** A session or page view ID: 128 random bits as hex. */
export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

const read = (): Saved | null => JSON.parse(sessionStorage.getItem(KEY) ?? "null");
const write = (saved: Saved) => sessionStorage.setItem(KEY, JSON.stringify(saved));

/** Continue this tab's session, or start one if there is none or it has ended. */
export function openSession(allowedParams: string[], visitorId: string | null): { session: Session; isNew: boolean } {
  const now = Date.now();
  const saved = read();
  const isNew = !saved || saved.isOpen || now - saved.lastActive >= SESSION_IDLE_MS;
  const session: Session = isNew
    ? {
        id: newId(), startedAt: now, entryPath: cleanPath(location.href, allowedParams), visitorId,
        ...sourceOf(location.href, document.referrer),
      }
    : { ...saved.session, visitorId };
  write({ session, lastActive: now, isOpen: true });
  return { session, isNew };
}

export const clearSession = () => sessionStorage.removeItem(KEY);

/** Remember when the visitor was last active, and whether this page still uses the session. */
export const saveSession = (session: Session, lastActive: number, isOpen: boolean) => write({ session, lastActive, isOpen });

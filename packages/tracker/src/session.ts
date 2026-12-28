import { cleanPath, type Session, type Source } from "@retrace/shared";

const KEY = "retrace";

export const NO_SOURCE: Source = { referrerHost: null, utmSource: null, utmMedium: null, utmCampaign: null };

/** A session or page view ID: 128 random bits as hex. */
export const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** This tab's session, and whether this page started it. */
export function openSession(): { session: Session; isNew: boolean } {
  const saved = sessionStorage.getItem(KEY);
  if (saved) return { session: JSON.parse(saved), isNew: false };
  const session: Session = {
    id: newId(), startedAt: Date.now(), entryPath: cleanPath(location.href), visitorId: null, ...NO_SOURCE,
  };
  sessionStorage.setItem(KEY, JSON.stringify(session));
  return { session, isNew: true };
}

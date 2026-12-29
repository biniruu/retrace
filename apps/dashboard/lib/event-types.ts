/** How often an event happened, and in how many visits. */
export type EventCount = { name: string; source: "code" | "click"; events: number; sessions: number };

/** A rule that turns clicks on some elements into an event. */
export type ClickEvent = { id: string; name: string; selector: string; createdAt: number };

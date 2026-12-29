import { DAY_MS } from "@retrace/shared";
import { now } from "./now";

/**
 * Replays of sessions that began before this are never shown. R2 deletes their
 * files at about the same time, but not to the minute.
 */
export const oldestReplay = () => now() - 30 * DAY_MS;

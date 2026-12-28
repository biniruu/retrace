/** A session ends after this long without input. */
export const SESSION_IDLE_MS = 30 * 60_000;
/** Time counts as active for this long after each input. */
export const ACTIVE_AFTER_INPUT_MS = 30_000;
/** How often the tracker sends events and replay chunks. */
export const SEND_EVERY_MS = 10_000;
/** Raw size, in characters, at which a replay chunk is sent early. */
export const CHUNK_CHARS = 200_000;
/** Recording pauses after this long without input. */
export const RECORDING_IDLE_MS = 5 * 60_000;
/** Recording stops this long after its session began. */
export const RECORDING_MAX_MS = 60 * 60_000;

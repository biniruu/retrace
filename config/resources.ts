// Read by the config loader in Node, not by the Workers.
declare const process: { env: Record<string, string | undefined> };

/** Database ID used by the local simulation. A deploy with it fails, by design. */
const LOCAL_D1_ID = "00000000-0000-4000-8000-000000000001";

/** Storage shared by the ingest and dashboard Workers. */
export const database = { name: "retrace", id: process.env.RETRACE_D1_ID ?? LOCAL_D1_ID };
export const replayBucket = { name: "retrace-replays" };

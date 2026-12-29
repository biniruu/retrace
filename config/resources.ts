// Read by the config loader in Node, not by the Workers.
declare const process: { env: Record<string, string | undefined> };

/** Database ID used by the local simulation. A deploy with it fails, by design. */
const LOCAL_D1_ID = "00000000-0000-4000-8000-000000000001";

/** Storage shared by the ingest and dashboard Workers. */
export const database = { name: "retrace", id: process.env.RETRACE_D1_ID ?? LOCAL_D1_ID };
export const replayBucket = { name: "retrace-replays" };

/**
 * Whether to build the public demo in place of the dashboard: SPEC.md section 10.
 * This one setting changes the Worker's name, its storage and its sign-in
 * together, so that no build can be open to everyone and hold real data.
 */
export const isDemo = process.env.RETRACE_DEMO === "true";
/** Also for the local simulation only. */
const LOCAL_DEMO_D1_ID = "00000000-0000-4000-8000-000000000002";
export const demoDatabase = { name: "retrace-demo", id: process.env.RETRACE_DEMO_D1_ID || LOCAL_DEMO_D1_ID };
export const demoReplayBucket = { name: "retrace-demo-replays" };
if (demoDatabase.id === database.id) throw new Error("RETRACE_DEMO_D1_ID and RETRACE_D1_ID are the same. The demo needs a database of its own.");

/** The moment that the demo takes for now, so that its data never gets old. The data is made for it. */
export const DEMO_NOW = Date.parse("2026-12-28T15:00:00Z");

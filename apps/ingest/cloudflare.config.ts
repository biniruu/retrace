import { bindings, defineConfig, defineWorker, triggers } from "cf/config";
import { database, replayBucket } from "../../config/resources.ts";

export default defineConfig({
  worker: defineWorker({
    name: "retrace-ingest",
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-12-28",
    triggers: [triggers.scheduled({ schedule: "0 3 * * *" })],
    // Keep off: request logs include visitor IP addresses, which must never be
    // stored. Turn on only to measure CPU with generated traffic.
    observability: { enabled: false },
    env: {
      DB: bindings.d1(database),
      REPLAYS: bindings.r2(replayBucket),
      // Milestone 0 only: keeps strangers from writing through the probes.
      PROBE_TOKEN: bindings.secret(),
    },
  }),
});

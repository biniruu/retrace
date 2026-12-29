import { bindings, defineConfig, defineWorker, triggers } from "cf/config";
import { database, replayBucket } from "../../config/resources.ts";

export default defineConfig({
  worker: defineWorker({
    name: "retrace-ingest",
    entrypoint: "./src/index.ts",
    compatibilityDate: "2026-12-28",
    // Otherwise every version ever deployed keeps an address of its own, also one
    // with a privacy bug that has been fixed since.
    previewUrls: false,
    triggers: [triggers.scheduled({ schedule: "0 3 * * *" })],
    // Keep off: request logs include visitor IP addresses, which must never be
    // stored. Turn on only to measure CPU with generated traffic.
    observability: { enabled: false },
    env: {
      DB: bindings.d1(database),
      REPLAYS: bindings.r2(replayBucket),
    },
  }),
});

import { bindings, defineConfig, defineWorker } from "cf/config";
import { database, demoDatabase, demoReplayBucket, isDemo, replayBucket } from "../../config/resources.ts";

export default defineConfig({
  worker: defineWorker({
    name: isDemo ? "retrace-demo" : "retrace-dashboard",
    entrypoint: "./worker.ts",
    compatibilityDate: "2026-12-28",
    // Old versions keep no address of their own.
    previewUrls: false,
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    // Per-request logs include CPU time. They also include IP addresses, so there
    // are none for the demo, which anyone can visit.
    observability: isDemo ? { enabled: false } : { enabled: true, redactQueryString: true },
    env: {
      DB: bindings.d1(isDemo ? demoDatabase : database),
      REPLAYS: bindings.r2(isDemo ? demoReplayBucket : replayBucket),
      ASSETS: bindings.assets(),
      // Shown in the install snippet.
      INGEST_ORIGIN: bindings.text(isDemo ? "https://retrace.example" : process.env.RETRACE_INGEST_ORIGIN ?? ""),
      // "true" lets everyone read and nobody change anything.
      DEMO: bindings.text(String(isDemo)),
      // Cloudflare Access. While either is empty, the API refuses every request.
      ACCESS_ISSUER: bindings.text(isDemo ? "" : process.env.RETRACE_ACCESS_ISSUER ?? ""),
      ACCESS_AUDIENCE: bindings.text(isDemo ? "" : process.env.RETRACE_ACCESS_AUDIENCE ?? ""),
    },
  }),
});

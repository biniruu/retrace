import { bindings, defineConfig, defineWorker } from "cf/config";
import { database, replayBucket } from "../../config/resources.ts";

export default defineConfig({
  worker: defineWorker({
    name: "retrace-dashboard",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-28",
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    // Per-request logs include CPU time.
    observability: { enabled: true, redactQueryString: true },
    env: {
      DB: bindings.d1(database),
      REPLAYS: bindings.r2(replayBucket),
      ASSETS: bindings.assets(),
      // Cloudflare Access. While either is empty, the API refuses every request.
      ACCESS_ISSUER: bindings.text(process.env.RETRACE_ACCESS_ISSUER ?? ""),
      ACCESS_AUDIENCE: bindings.text(process.env.RETRACE_ACCESS_AUDIENCE ?? ""),
    },
  }),
});

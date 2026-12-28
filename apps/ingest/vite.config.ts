import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

const tracker = fileURLToPath(new URL("../../packages/tracker", import.meta.url));

export default defineConfig(({ isPreview }) => {
  // Built here, so that no way of running or deploying this Worker can leave the
  // tracker out. In its own process, because a build changes Vite's NODE_ENV.
  if (!isPreview) execFileSync(process.execPath, ["build.ts"], { cwd: tracker, stdio: "inherit" });
  return {
    // Cloudflare serves these files without running the Worker.
    publicDir: `${tracker}/dist`,
    // Both Workers share one local D1 and R2, as they will in production.
    plugins: [cloudflare({ persistState: { path: "../../.local/state" }, inspectorPort: false })],
  };
});

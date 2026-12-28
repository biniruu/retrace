import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite";

export default defineConfig({
  // Both Workers share one local D1 and R2, as they will in production.
  plugins: [cloudflare({ persistState: { path: "../../.local/state" }, inspectorPort: false })],
});

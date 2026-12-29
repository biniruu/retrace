import { cloudflare } from "@cloudflare/vite-plugin";
import { staticAssetsAdapter } from "@vinext/cloudflare/cache/static-assets-adapter";
import vinext from "vinext";
import { defineConfig } from "vite";
import { DEMO_NOW, isDemo } from "../../config/resources.ts";

export default defineConfig({
  define: { __DEMO_NOW__: JSON.stringify(isDemo ? DEMO_NOW : null) },
  plugins: [
    vinext({
      // Pages are prerendered shells served as files; data comes from /api.
      cache: { cdn: staticAssetsAdapter() },
      prerender: { routes: "*" },
    }),
    cloudflare({
      viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
      // Both Workers share one local D1 and R2, as they will in production. The demo has its own.
      persistState: { path: isDemo ? "../../.local/demo" : "../../.local/state" },
      inspectorPort: false,
    }),
  ],
});

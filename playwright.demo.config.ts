import { defineConfig } from "@playwright/test";

/** The public demo: another build of the dashboard, with storage of its own. */
export default defineConfig({
  testDir: "tests/demo",
  globalSetup: "./tests/demo/setup.ts",
  fullyParallel: true,
  workers: 3,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    browserName: "chromium",
    baseURL: "http://localhost:3001",
    // As in playwright.config.ts: another browser with the same engine.
    launchOptions: { executablePath: process.env.E2E_CHROMIUM || undefined },
  },
});

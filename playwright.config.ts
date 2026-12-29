import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/setup.ts",
  // They share the servers and the database, so each test looks only at its own visits.
  fullyParallel: true,
  workers: 3,
  timeout: 30_000,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        // The ingest Worker refuses bots, and "HeadlessChrome" is one. Playwright's
        // own setting for this does not reach what a page sends while it closes.
        launchOptions: {
          args: [`--user-agent=${devices["Desktop Chrome"].userAgent}`],
          // Another browser with the same engine, such as an older Chrome, or Edge.
          executablePath: process.env.E2E_CHROMIUM || undefined,
        },
      },
    },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});

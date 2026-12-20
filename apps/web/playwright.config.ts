import { defineConfig } from "@playwright/test";

// End-to-end tests against the local stack and fixtures (pnpm db:reset:local).
// Uses the installed Google Chrome, so no browser download is needed.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  use: { channel: "chrome", headless: true },
  webServer: {
    command: "pnpm exec next dev -p 3100",
    url: "http://admin.localhost:3100/login",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});

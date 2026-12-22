import { defineConfig } from "@playwright/test";
import { ADMIN, PORT } from "./e2e/hosts";

// End-to-end tests against the local stack. Fixtures are loaded before the run and
// removed after it (e2e/global-setup.ts, global-teardown.ts).
// Uses the installed Google Chrome, so no browser download is needed.
// Starts `next dev` on E2E_PORT (default 3100), or reuses a server already running there.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  globalSetup: "./e2e/global-setup.ts",
  globalTeardown: "./e2e/global-teardown.ts",
  use: { channel: "chrome", headless: true },
  webServer: {
    command: `pnpm exec next dev -p ${PORT}`,
    url: `${ADMIN}/login`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});

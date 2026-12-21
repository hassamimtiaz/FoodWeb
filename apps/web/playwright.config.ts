import { defineConfig } from "@playwright/test";
import { ADMIN, PORT } from "./e2e/hosts";

// End-to-end tests against the local stack and fixtures (pnpm db:reset:local).
// Uses the installed Google Chrome, so no browser download is needed.
// Starts `next dev` on E2E_PORT (default 3100), or reuses a server already running there.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  use: { channel: "chrome", headless: true },
  webServer: {
    command: `pnpm exec next dev -p ${PORT}`,
    url: `${ADMIN}/login`,
    reuseExistingServer: true,
    timeout: 120_000,
  },
});

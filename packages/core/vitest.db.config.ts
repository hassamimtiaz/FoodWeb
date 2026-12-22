import { defineConfig } from "vitest/config";

// Database tests (pnpm test:db): load the fixtures before the run, remove them after.
export default defineConfig({
  test: {
    dir: "test",
    globalSetup: ["./test/global-setup.ts"],
  },
});

// Loads the test fixtures before the browser tests; global-teardown.ts removes them.
// Playwright compiles these files as CommonJS, so paths use __dirname.
import { execFileSync } from "node:child_process";
import path from "node:path";

export const fixtures = (action: "load" | "clean") =>
  execFileSync("node", [path.join(__dirname, "../../../scripts/test-fixtures.mjs"), action], { stdio: "inherit" });

export default function globalSetup() {
  fixtures("load");
}

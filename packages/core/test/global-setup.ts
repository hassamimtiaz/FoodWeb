// Loads the test fixtures into the local database before the run and removes them (and
// whatever the tests created) afterwards. See scripts/test-fixtures.mjs.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../../scripts/test-fixtures.mjs", import.meta.url));
const run = (action: "load" | "clean") => execFileSync("node", [script, action], { stdio: "inherit" });

export default function setup() {
  run("load");
  return () => run("clean");
}

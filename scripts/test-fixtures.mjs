// Loads or removes the test fixtures in the LOCAL database. The test suites call this
// before and after a run, so day-to-day local data holds only what you create yourself.
//
//   node scripts/test-fixtures.mjs load    clean, then insert the fixtures
//   node scripts/test-fixtures.mjs clean   remove fixtures and everything tests created
//
// Test accounts all end in @example.test; the cleanup only removes data tied to those
// accounts or to the two fixture businesses.
import { assertLocalOnly, psqlFile } from "./lib/local-db.mjs";

const action = process.argv[2];
if (process.argv.length !== 3 || !["load", "clean"].includes(action)) {
  console.error("Usage: node scripts/test-fixtures.mjs load|clean");
  process.exit(1);
}
assertLocalOnly("test-fixtures");

psqlFile("scripts/sql/test-fixtures-clean.sql");
if (action === "load") psqlFile("scripts/sql/test-fixtures.sql");

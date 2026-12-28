// Rebuilds the LOCAL database from migrations with no business data: only the runtime
// logins, the local deployment record and one platform owner to sign in with.
// Test data is loaded by the test suites themselves (scripts/test-fixtures.mjs).
//
//   pnpm db:reset:local
//   PLATFORM_OWNER_EMAIL=you@example.com PLATFORM_OWNER_PASSWORD=... pnpm db:reset:local
import { execFileSync } from "node:child_process";
import { assertLocalOnly, psqlFile } from "./lib/local-db.mjs";

if (process.argv.length > 2) {
  console.error("db:reset:local takes no arguments. It only ever resets the local database.");
  process.exit(1);
}
assertLocalOnly("db:reset:local");

const email = (process.env.PLATFORM_OWNER_EMAIL ?? "owner@platform.test").trim().toLowerCase();
const password = process.env.PLATFORM_OWNER_PASSWORD ?? "password123";
if (!/^[^\s@'\\]+@[^\s@'\\]+\.[^\s@'\\]+$/.test(email)) {
  console.error(`PLATFORM_OWNER_EMAIL "${email}" doesn't look like an email address.`);
  process.exit(1);
}
if (email.endsWith("@example.test")) {
  console.error("Use an address that doesn't end in @example.test: the tests remove those accounts.");
  process.exit(1);
}
if (password.length < 8 || /['\\]/.test(password)) {
  console.error("PLATFORM_OWNER_PASSWORD needs at least 8 characters and no quotes or backslashes.");
  process.exit(1);
}

execFileSync("pnpm", ["exec", "supabase", "db", "reset", "--no-seed"], { stdio: "inherit" });
// The reset empties Storage's tables too: recreate the buckets declared in supabase/config.jsonc
// (the CLI targets the local stack unless told --remote).
execFileSync("pnpm", ["exec", "supabase", "seed", "buckets"], { stdio: "inherit" });
psqlFile("scripts/sql/local-runtime-logins.sql");
psqlFile("scripts/sql/local-deployment.sql");
psqlFile("scripts/sql/local-platform-owner.sql", { owner_email: email, owner_password: password });

console.log(`
Local database rebuilt. No businesses yet.
Platform console: http://platform.localhost:3000
Sign in as:       ${email}${process.env.PLATFORM_OWNER_PASSWORD ? "" : "  (password: password123)"}
`);

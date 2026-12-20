// Rebuilds the LOCAL database from migrations, then adds local runtime logins and fixtures.
// Refuses to run against anything but the local Docker stack.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

if (process.argv.length > 2) {
  console.error("db:reset:local takes no arguments. It only ever resets the local database.");
  process.exit(1);
}
for (const name of ["SUPABASE_DB_URL", "DATABASE_URL", "SUPABASE_ACCESS_TOKEN"]) {
  if (process.env[name]) {
    console.error(`Refusing to run: ${name} is set. Unset it so nothing can point at a remote database.`);
    process.exit(1);
  }
}
if (process.env.APP_ENV && process.env.APP_ENV !== "development") {
  console.error(`Refusing to run: APP_ENV is "${process.env.APP_ENV}", not "development".`);
  process.exit(1);
}

const run = (args) => execFileSync("pnpm", ["exec", "supabase", ...args], { stdio: "inherit" });

// psql inside the local database container: runs multi-statement files, and can only
// ever reach the local stack.
const config = readFileSync(new URL("../supabase/config.jsonc", import.meta.url), "utf8");
const projectId = config.match(/"project_id":\s*"([^"]+)"/)?.[1];
if (!projectId) throw new Error("project_id not found in supabase/config.jsonc");
const psql = (file) =>
  execFileSync("docker", ["exec", "-i", `supabase_db_${projectId}`, "psql", "-U", "postgres", "-d", "postgres", "-q", "-v", "ON_ERROR_STOP=1"], {
    input: readFileSync(new URL(`../${file}`, import.meta.url)),
    stdio: ["pipe", "inherit", "inherit"],
  });

run(["db", "reset", "--no-seed"]);
psql("scripts/sql/local-runtime-logins.sql");
psql("scripts/sql/local-fixtures.sql");
console.log("Local database rebuilt.");

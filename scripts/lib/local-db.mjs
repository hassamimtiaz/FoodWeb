// Helpers for scripts that touch the LOCAL Docker database only. They refuse to run when
// anything could point them at a hosted project, and they reach Postgres through
// `docker exec` into the local container, which can't reach any other database.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export function assertLocalOnly(scriptName) {
  for (const name of ["SUPABASE_DB_URL", "DATABASE_URL", "SUPABASE_ACCESS_TOKEN"]) {
    if (process.env[name]) {
      console.error(`${scriptName}: refusing to run, ${name} is set. Unset it so nothing can point at a remote database.`);
      process.exit(1);
    }
  }
  if (process.env.APP_ENV && process.env.APP_ENV !== "development") {
    console.error(`${scriptName}: refusing to run, APP_ENV is "${process.env.APP_ENV}", not "development".`);
    process.exit(1);
  }
}

const config = readFileSync(new URL("../../supabase/config.jsonc", import.meta.url), "utf8");
const projectId = config.match(/"project_id":\s*"([^"]+)"/)?.[1];
if (!projectId) throw new Error("project_id not found in supabase/config.jsonc");

/** Runs a SQL file (path from the repo root) in the local database container, as postgres. */
export function psqlFile(file, vars = {}) {
  const varArgs = Object.entries(vars).flatMap(([k, v]) => ["-v", `${k}=${v}`]);
  execFileSync(
    "docker",
    ["exec", "-i", `supabase_db_${projectId}`, "psql", "-U", "postgres", "-d", "postgres", "-q", "-v", "ON_ERROR_STOP=1", ...varArgs],
    { input: readFileSync(new URL(`../../${file}`, import.meta.url)), stdio: ["pipe", "inherit", "inherit"] },
  );
}

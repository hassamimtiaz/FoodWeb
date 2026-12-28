// Runs one SQL statement in the LOCAL Docker database (as postgres), for the few browser
// tests that must change data mid-test. Same safety as scripts/lib/local-db.mjs: it goes
// through `docker exec` into the local container, which can't reach any other database.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const config = readFileSync(path.join(__dirname, "../../../supabase/config.jsonc"), "utf8");
const projectId = config.match(/"project_id":\s*"([^"]+)"/)?.[1];

export function localSql(sql: string): string {
  if (!projectId) throw new Error("project_id not found in supabase/config.jsonc");
  if (process.env.SUPABASE_DB_URL || process.env.DATABASE_URL) throw new Error("Refusing: a remote database URL is set.");
  return execFileSync(
    "docker",
    ["exec", "-i", `supabase_db_${projectId}`, "psql", "-U", "postgres", "-d", "postgres", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1"],
    { input: sql, encoding: "utf8" },
  ).trim();
}

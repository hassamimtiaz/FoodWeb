// Builds supabase/full_schema.sql by joining every migration in order.
// Run with `pnpm db:schema` after adding a migration.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = new URL("../supabase/migrations/", import.meta.url);
const out = new URL("../supabase/full_schema.sql", import.meta.url);

const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const header = `-- GENERATED FILE, do not edit. Rebuild with: pnpm db:schema
-- Complete schema for a NEW, EMPTY Supabase project. Existing databases: use pnpm db:push.
-- Includes migrations up to: ${files.at(-1)}
`;
const parts = files.map((f) => `-- >>> ${f}\n\n${readFileSync(new URL(f, dir), "utf8").trim()}\n`);
writeFileSync(out, [header, ...parts].join("\n"));
console.log(`Wrote supabase/full_schema.sql from ${files.length} migration(s)`);

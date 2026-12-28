// Loads or removes the test fixtures in the LOCAL database. The test suites call this
// before and after a run, so day-to-day local data holds only what you create yourself.
//
//   node scripts/test-fixtures.mjs load    clean, then insert the fixtures
//   node scripts/test-fixtures.mjs clean   remove fixtures and everything tests created
//
// Test accounts all end in @example.test; the cleanup only removes data tied to those
// accounts or to the fixture businesses, including their files in local Storage.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { assertLocalOnly, psqlFile, psqlLines } from "./lib/local-db.mjs";

const action = process.argv[2];
if (process.argv.length !== 3 || !["load", "clean"].includes(action)) {
  console.error("Usage: node scripts/test-fixtures.mjs load|clean");
  process.exit(1);
}
assertLocalOnly("test-fixtures");

await removeTestMedia();
psqlFile("scripts/sql/test-fixtures-clean.sql");
if (action === "load") psqlFile("scripts/sql/test-fixtures.sql");

/**
 * Deletes test businesses' files from the local "media" bucket through its S3 API (deleting
 * storage.objects rows directly would leave the files behind). Uses the local stack's own
 * keys from `supabase status`, which only exist on this machine.
 */
async function removeTestMedia() {
  const keys = psqlLines("scripts/sql/test-media-keys.sql");
  if (keys.length === 0) return;
  const status = JSON.parse(execFileSync("pnpm", ["exec", "supabase", "status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  if (!/^http:\/\/127\.0\.0\.1:/.test(status.STORAGE_S3_URL ?? "")) throw new Error("test-fixtures: local Storage isn't running.");
  // The S3 client is a dependency of packages/core, not of the repo root.
  const require = createRequire(new URL("../packages/core/package.json", import.meta.url));
  const { S3Client, DeleteObjectCommand } = require("@aws-sdk/client-s3");
  const s3 = new S3Client({
    endpoint: status.STORAGE_S3_URL, region: status.S3_PROTOCOL_REGION, forcePathStyle: true,
    credentials: { accessKeyId: status.S3_PROTOCOL_ACCESS_KEY_ID, secretAccessKey: status.S3_PROTOCOL_ACCESS_KEY_SECRET },
  });
  for (const Key of keys) await s3.send(new DeleteObjectCommand({ Bucket: "media", Key }));
}

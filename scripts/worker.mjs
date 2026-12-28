// Local outbox worker (ADR-022): calls the admin app's /internal/outbox every 15 seconds, so
// failed notifications are retried while you develop. Needs `pnpm dev` running and
// WORKER_SECRET in apps/web/.env.local. Prints counts only. Stop with Ctrl+C.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const envFile = fileURLToPath(new URL("../apps/web/.env.local", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);
const { WORKER_SECRET, ADMIN_URL } = process.env;
if (!WORKER_SECRET || !ADMIN_URL) {
  console.error("Set WORKER_SECRET and ADMIN_URL in apps/web/.env.local first.");
  process.exit(1);
}
const target = process.env.WORKER_URL ?? new URL("/internal/outbox", ADMIN_URL).toString();
const every = Number(process.env.WORKER_INTERVAL_SECONDS ?? 15) * 1000;

async function tick() {
  const at = new Date().toLocaleTimeString();
  try {
    const res = await fetch(target, { method: "POST", headers: { Authorization: `Bearer ${WORKER_SECRET}` }, signal: AbortSignal.timeout(60_000) });
    if (!res.ok) return console.error(`${at}  ${target} answered HTTP ${res.status}`);
    const r = await res.json();
    if (r.claimed) console.log(`${at}  claimed ${r.claimed}: done ${r.done}, retry later ${r.retried}, gave up ${r.dead}`);
  } catch {
    console.error(`${at}  couldn't reach ${target}. Is pnpm dev running?`);
  }
}

console.log(`Outbox worker: ${target} every ${every / 1000}s. Ctrl+C to stop.`);
await tick();
setInterval(tick, every);

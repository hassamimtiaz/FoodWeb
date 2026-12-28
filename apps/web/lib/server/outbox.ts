import "server-only";
import { after } from "next/server";
import { runOutbox } from "@repo/core";
import { outboxDeps } from "./db";

// One background run per business per server at a time. A change made while a run is busy
// asks it for one more pass instead of starting another, so a burst of orders can't take
// every database connection from page requests (the pool has 5 per process).
const g = globalThis as unknown as { __outboxRuns?: Map<string, "running" | "again"> };

/**
 * Sends this business's due notifications after the response has gone out (ADR-022), so the
 * customer or staff member never waits for the email provider. Anything that fails here is
 * picked up by the scheduled run. Call only from a server action or route handler.
 */
export function sendNotificationsSoon(tenantId: string): void {
  after(async () => {
    const runs = (g.__outboxRuns ??= new Map());
    if (runs.has(tenantId)) {
      runs.set(tenantId, "again");
      return;
    }
    try {
      do {
        runs.set(tenantId, "running");
        await runOutbox(outboxDeps(), { tenantId });
      } while (runs.get(tenantId) === "again");
    } catch {
      // No details: they could include customer data. The scheduled run retries.
      console.error("Outbox run after the response failed; the scheduled run will retry.");
    } finally {
      runs.delete(tenantId);
    }
  });
}

import { createHash, timingSafeEqual } from "node:crypto";
import { runOutbox } from "@repo/core";
import { outboxDeps } from "@/lib/server/db";
import { serverEnv } from "@/lib/server/env";

// Scheduled outbox run (ADR-022), on the admin host at /internal/outbox. Sends due order
// notifications for every business on this deployment and retries failed ones. Needs
// `Authorization: Bearer <WORKER_SECRET>`; off (404) when no secret is set. Locally
// `pnpm worker` calls it; in production a scheduler (Vercel Cron, which sends GET) will.
// The answer has counts only, never order or customer details.

export const dynamic = "force-dynamic";

const digest = (v: string) => createHash("sha256").update(v).digest();

async function run(request: Request): Promise<Response> {
  const secret = serverEnv().WORKER_SECRET;
  if (!secret) return new Response(null, { status: 404 });
  // Compare digests so the check takes the same time whatever was sent.
  const given = digest(request.headers.get("authorization") ?? "");
  if (!timingSafeEqual(given, digest(`Bearer ${secret}`))) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  }
  const result = await runOutbox(outboxDeps());
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}

export const POST = run;
export const GET = run;

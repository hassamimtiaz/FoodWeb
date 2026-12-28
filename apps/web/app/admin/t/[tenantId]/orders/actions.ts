"use server";

import { changeOrderStatus, isAppError, requireTenantAccess } from "@repo/core";
import { pools } from "@/lib/server/db";
import { getPrincipal } from "@/lib/server/session";

// No redirect() here (ADR-018). The core service checks the person's branch, the step's
// permission and the version the screen last saw; nothing here grants access.

export type StatusResult = { ok?: true; error?: string; code?: string; fields?: Readonly<Record<string, string>> };

export async function changeStatusAction(
  tenantId: string, orderId: string, to: string, expectedVersion: number, reason?: string,
): Promise<StatusResult> {
  const principal = await getPrincipal();
  if (!principal) return { error: "Your session ended. Sign in again.", code: "UNAUTHENTICATED" };
  try {
    const ctx = await requireTenantAccess(pools().platform, principal, String(tenantId));
    await changeOrderStatus(pools().router, ctx, {
      orderId: String(orderId),
      to: String(to),
      expectedVersion: Number(expectedVersion),
      reason: typeof reason === "string" ? reason.slice(0, 600) : undefined,
    });
    return { ok: true };
  } catch (e) {
    if (isAppError(e)) return { error: e.message, code: e.code, fields: e.fields };
    throw e;
  }
}

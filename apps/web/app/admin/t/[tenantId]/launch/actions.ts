"use server";

import { isAppError, publishStorefront, requireTenantAccess } from "@repo/core";
import { pools } from "@/lib/server/db";
import { getPrincipal } from "@/lib/server/session";

// No redirect() here (ADR-018). The core checks membership, `business.manage` and every
// required step again; nothing here grants access.

export type PublishStorefrontState = { error?: string; fields?: Readonly<Record<string, string>>; done?: boolean };

export async function publishStorefrontAction(tenantId: string, confirmed: boolean): Promise<PublishStorefrontState> {
  const principal = await getPrincipal();
  if (!principal) return { error: "Your session ended. Sign in again." };
  try {
    const ctx = await requireTenantAccess(pools().platform, principal, tenantId);
    await publishStorefront(pools(), ctx, { confirmed: confirmed === true });
    return { done: true };
  } catch (e) {
    if (isAppError(e)) return { error: e.message, fields: e.fields };
    throw e;
  }
}

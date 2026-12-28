"use server";

import {
  addClosure, isAppError, removeClosure, requireTenantAccess, saveBranchHours, updateBranch, type TenantContext,
} from "@repo/core";
import type { Slot } from "@repo/core/hours";
import { parseMoney } from "@repo/core/money";
import { pools } from "@/lib/server/db";
import { getPrincipal } from "@/lib/server/session";

// No redirect() here (ADR-018). The core services check `branch.manage` and the person's
// branches; nothing here grants access.

type Fields = Readonly<Record<string, string>>;
export type FormState = { error?: string; fields?: Fields; savedAt?: number };

const SESSION_ENDED = "Your session ended. Sign in again.";

async function asMember(tenantId: string, work: (ctx: TenantContext) => Promise<void>): Promise<FormState> {
  const principal = await getPrincipal();
  if (!principal) return { error: SESSION_ENDED };
  try {
    const ctx = await requireTenantAccess(pools().platform, principal, tenantId);
    await work(ctx);
    return { savedAt: Date.now() };
  } catch (e) {
    if (isAppError(e)) return { error: e.message, fields: e.fields };
    throw e;
  }
}

const text = (form: FormData, key: string, max: number) => String(form.get(key) ?? "").slice(0, max);
const money = (form: FormData, key: string) => parseMoney(text(form, key, 30) || "0") ?? Number.NaN;

export async function saveBranchAction(tenantId: string, branchId: string, _prev: FormState, form: FormData): Promise<FormState> {
  return asMember(tenantId, (ctx) =>
    updateBranch(pools().router, ctx, String(branchId), {
      name: text(form, "name", 200),
      address: text(form, "address", 600),
      pickupEnabled: form.get("pickupEnabled") === "on",
      deliveryEnabled: form.get("deliveryEnabled") === "on",
      minOrderMinor: money(form, "minOrder"),
      deliveryFeeMinor: money(form, "deliveryFee"),
      orderingPaused: form.get("orderingPaused") === "on",
    }),
  );
}

export async function saveHoursAction(tenantId: string, branchId: string, slots: Slot[]): Promise<FormState> {
  const list = Array.isArray(slots) ? slots.slice(0, 50) : [];
  return asMember(tenantId, (ctx) => saveBranchHours(pools().router, ctx, String(branchId), list));
}

export async function addClosureAction(tenantId: string, branchId: string, _prev: FormState, form: FormData): Promise<FormState> {
  return asMember(tenantId, async (ctx) => {
    await addClosure(pools().router, ctx, String(branchId), {
      from: text(form, "from", 10), to: text(form, "to", 10), reason: text(form, "reason", 200),
    });
  });
}

export async function removeClosureAction(tenantId: string, branchId: string, closureId: string): Promise<FormState> {
  return asMember(tenantId, (ctx) => removeClosure(pools().router, ctx, String(branchId), String(closureId)));
}

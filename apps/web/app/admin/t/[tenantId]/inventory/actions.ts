"use server";

import {
  createIngredient, isAppError, recordCount, recordPurchase, recordWaste, renameIngredient, requireTenantAccess,
  setIngredientArchived, type TenantContext,
} from "@repo/core";
import { parseQuantity } from "@repo/core/inventory-units";
import { parseMoney } from "@repo/core/money";
import { pools } from "@/lib/server/db";
import { getPrincipal } from "@/lib/server/session";

// No redirect() here (ADR-018). The core services check the inventory permissions and the
// person's branches; nothing here grants access.

type Fields = Readonly<Record<string, string>>;
export type FormState = { error?: string; fields?: Fields; savedAt?: number; message?: string; redirectTo?: string };

const SESSION_ENDED = "Your session ended. Sign in again.";

async function asMember(tenantId: string, work: (ctx: TenantContext) => Promise<Omit<FormState, "savedAt"> | void>): Promise<FormState> {
  const principal = await getPrincipal();
  if (!principal) return { error: SESSION_ENDED };
  try {
    const ctx = await requireTenantAccess(pools().platform, principal, tenantId);
    const result = await work(ctx);
    return { ...(result ?? {}), savedAt: Date.now() };
  } catch (e) {
    if (isAppError(e)) return { error: e.message, fields: e.fields };
    throw e;
  }
}

const text = (form: FormData, key: string, max: number) => String(form.get(key) ?? "").slice(0, max);
const quantity = (form: FormData) => parseQuantity(text(form, "quantity", 30)) ?? Number.NaN;

export async function createIngredientAction(tenantId: string, _prev: FormState, form: FormData): Promise<FormState> {
  return asMember(tenantId, async (ctx) => {
    const { id } = await createIngredient(pools().router, ctx, {
      name: text(form, "name", 200), unit: text(form, "unit", 10), kind: text(form, "kind", 20),
    });
    return { redirectTo: `/t/${tenantId}/inventory/${id}` };
  });
}

export async function renameIngredientAction(tenantId: string, ingredientId: string, _prev: FormState, form: FormData): Promise<FormState> {
  return asMember(tenantId, async (ctx) => {
    await renameIngredient(pools().router, ctx, String(ingredientId), { name: text(form, "name", 200) });
  });
}

export async function archiveIngredientAction(tenantId: string, ingredientId: string, archived: boolean): Promise<FormState> {
  return asMember(tenantId, async (ctx) => {
    await setIngredientArchived(pools().router, ctx, String(ingredientId), archived === true);
  });
}

type Entry = { ingredientId: string; branchId: string };

export async function recordPurchaseAction(tenantId: string, entry: Entry, _prev: FormState, form: FormData): Promise<FormState> {
  return asMember(tenantId, async (ctx) => {
    await recordPurchase(pools().router, ctx, {
      ingredientId: String(entry.ingredientId), branchId: String(entry.branchId),
      quantity: quantity(form), unit: text(form, "unit", 10),
      totalMinor: parseMoney(text(form, "total", 30)) ?? Number.NaN,
      supplier: text(form, "supplier", 200), note: text(form, "note", 400),
    });
    return { message: "Purchase recorded." };
  });
}

export async function recordWasteAction(tenantId: string, entry: Entry, _prev: FormState, form: FormData): Promise<FormState> {
  return asMember(tenantId, async (ctx) => {
    await recordWaste(pools().router, ctx, {
      ingredientId: String(entry.ingredientId), branchId: String(entry.branchId),
      quantity: quantity(form), unit: text(form, "unit", 10), reason: text(form, "reason", 20), note: text(form, "note", 400),
    });
    return { message: "Waste recorded." };
  });
}

export async function recordCountAction(tenantId: string, entry: Entry, _prev: FormState, form: FormData): Promise<FormState> {
  return asMember(tenantId, async (ctx) => {
    const r = await recordCount(pools().router, ctx, {
      ingredientId: String(entry.ingredientId), branchId: String(entry.branchId),
      quantity: quantity(form), unit: text(form, "unit", 10), note: text(form, "note", 400),
    });
    return { message: r.difference === 0 ? "Count recorded: it matched." : "Count recorded. The difference is in the history." };
  });
}

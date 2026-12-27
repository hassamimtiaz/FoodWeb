"use server";

import {
  archiveCategory, archiveMenuItem, archiveModifierGroup, createCategory, isAppError, moveCategory, moveMenuItem,
  requireTenantAccess, saveMenuItem, saveModifierGroup, setItemAvailability, updateCategory,
  type ModifierOptionInput, type MoveDirection, type TenantContext, type VariantInput,
} from "@repo/core";
import { parseMoney, parseMoneyDelta } from "@repo/core/money";
import { pools } from "@/lib/server/db";
import { getPrincipal } from "@/lib/server/session";

// No redirect() here (ADR-018): actions return where to go and the client navigates.
// The core services check membership and `menu.manage`; nothing here grants access.

export type ActionResult = { error?: string };
export type CategoryFormState = ActionResult & {
  fields?: Readonly<Record<string, string>>;
  values?: { name: string; published: boolean };
  done?: boolean;
};
export type ItemFormState = ActionResult & { fields?: Readonly<Record<string, string>>; redirectTo?: string };

const SESSION_ENDED = "Your session ended. Sign in again.";

/** Runs `work` for the signed-in member of the business, turning core errors into a message. */
async function asMember<T extends ActionResult>(
  tenantId: string, work: (ctx: TenantContext) => Promise<T>, onError: (e: { message: string; fields?: Readonly<Record<string, string>> }) => T,
): Promise<T> {
  const principal = await getPrincipal();
  if (!principal) return onError({ message: SESSION_ENDED });
  try {
    const ctx = await requireTenantAccess(pools().platform, principal, tenantId);
    return await work(ctx);
  } catch (e) {
    if (isAppError(e)) return onError({ message: e.message, fields: e.fields });
    throw e;
  }
}

const simple = (tenantId: string, work: (ctx: TenantContext) => Promise<void>) =>
  asMember<ActionResult>(tenantId, async (ctx) => (await work(ctx), {}), (e) => ({ error: e.message }));

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export async function saveCategoryAction(
  tenantId: string, categoryId: string | null, _prev: CategoryFormState, form: FormData,
): Promise<CategoryFormState> {
  const values = { name: String(form.get("name") ?? "").slice(0, 200), published: form.get("published") === "on" };
  return asMember<CategoryFormState>(
    tenantId,
    async (ctx) => {
      if (categoryId) await updateCategory(pools().router, ctx, categoryId, values);
      else await createCategory(pools().router, ctx, values);
      return { done: true };
    },
    (e) => ({ error: e.message, fields: e.fields, values }),
  );
}

export async function archiveCategoryAction(tenantId: string, categoryId: string): Promise<ActionResult> {
  return simple(tenantId, (ctx) => archiveCategory(pools().router, ctx, categoryId));
}

export async function moveCategoryAction(tenantId: string, categoryId: string, direction: MoveDirection): Promise<ActionResult> {
  return simple(tenantId, (ctx) => moveCategory(pools().router, ctx, categoryId, direction));
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

/**
 * Form fields: name, categoryId, description, basePrice, published, available,
 * variants.N.{id,name,price,enabled}, and modifierGroupIds (repeated, in display order).
 */
export async function saveItemAction(
  tenantId: string, itemId: string | null, _prev: ItemFormState, form: FormData,
): Promise<ItemFormState> {
  const text = (key: string, max = 1000) => String(form.get(key) ?? "").slice(0, max);
  const rows = rowNumbers(form, "variants");
  const variants: VariantInput[] = rows.map((n) => {
    const id = text(`variants.${n}.id`, 36);
    return {
      ...(id ? { id } : {}),
      name: text(`variants.${n}.name`, 200),
      // Unreadable amounts become NaN; the core answers with the field's usual message.
      priceDeltaMinor: parseMoneyDelta(text(`variants.${n}.price`, 30) || "0") ?? Number.NaN,
      enabled: form.get(`variants.${n}.enabled`) === "on",
    };
  });

  return asMember<ItemFormState>(
    tenantId,
    async (ctx) => {
      await saveMenuItem(pools().router, ctx, itemId, {
        categoryId: text("categoryId", 36),
        name: text("name", 200),
        description: text("description", 2000),
        basePriceMinor: parseMoney(text("basePrice", 30)) ?? Number.NaN,
        published: form.get("published") === "on",
        available: form.get("available") === "on",
        variants,
        modifierGroupIds: form.getAll("modifierGroupIds").map((v) => String(v).slice(0, 36)).slice(0, 50),
      });
      return { redirectTo: `/t/${tenantId}/menu` };
    },
    // Field keys use the submitted row numbers, which match the rows on screen.
    (e) => ({ error: e.message, fields: e.fields && remapRows(e.fields, "variants", rows) }),
  );
}

/** Row numbers of a repeated group of fields (e.g. variants.0.name, variants.2.name -> [0, 2]). */
function rowNumbers(form: FormData, list: string): number[] {
  const pattern = new RegExp(`^${list}\\.(\\d{1,2})\\.name$`);
  return [...form.keys()]
    .map((k) => pattern.exec(k)?.[1])
    .filter((n): n is string => n !== undefined)
    .map(Number)
    .sort((a, b) => a - b);
}

/** The core numbers rows 0..n-1 in submitted order; the form's row numbers may have gaps. */
function remapRows(fields: Readonly<Record<string, string>>, list: string, rows: number[]): Record<string, string> {
  const pattern = new RegExp(`^${list}\\.(\\d+)\\.`);
  return Object.fromEntries(
    Object.entries(fields).map(([key, message]) => [
      key.replace(pattern, (_, i: string) => `${list}.${rows[Number(i)] ?? i}.`),
      message,
    ]),
  );
}

export async function setAvailabilityAction(tenantId: string, itemId: string, available: boolean): Promise<ActionResult> {
  return simple(tenantId, (ctx) => setItemAvailability(pools().router, ctx, itemId, available));
}

export async function moveItemAction(tenantId: string, itemId: string, direction: MoveDirection): Promise<ActionResult> {
  return simple(tenantId, (ctx) => moveMenuItem(pools().router, ctx, itemId, direction));
}

export async function archiveItemAction(tenantId: string, itemId: string): Promise<ActionResult & { redirectTo?: string }> {
  return asMember<ActionResult & { redirectTo?: string }>(
    tenantId,
    async (ctx) => (await archiveMenuItem(pools().router, ctx, itemId), { redirectTo: `/t/${tenantId}/menu` }),
    (e) => ({ error: e.message }),
  );
}

// ---------------------------------------------------------------------------
// Option groups
// ---------------------------------------------------------------------------

export type GroupFormState = ActionResult & { fields?: Readonly<Record<string, string>>; redirectTo?: string };

/** Form fields: name, minSelections, maxSelections, options.N.{id,name,price,enabled}. */
export async function saveGroupAction(
  tenantId: string, groupId: string | null, _prev: GroupFormState, form: FormData,
): Promise<GroupFormState> {
  const text = (key: string, max = 200) => String(form.get(key) ?? "").slice(0, max);
  // Whole numbers only; anything else becomes NaN and gets the field's usual message.
  const whole = (key: string) => (/^\s*\d{1,3}\s*$/.test(text(key, 10)) ? Number(text(key, 10)) : Number.NaN);
  const rows = rowNumbers(form, "options");
  const options: ModifierOptionInput[] = rows.map((n) => {
    const id = text(`options.${n}.id`, 36);
    return {
      ...(id ? { id } : {}),
      name: text(`options.${n}.name`),
      priceDeltaMinor: parseMoney(text(`options.${n}.price`, 30) || "0") ?? Number.NaN,
      enabled: form.get(`options.${n}.enabled`) === "on",
    };
  });

  return asMember<GroupFormState>(
    tenantId,
    async (ctx) => {
      await saveModifierGroup(pools().router, ctx, groupId, {
        name: text("name"), minSelections: whole("minSelections"), maxSelections: whole("maxSelections"), options,
      });
      return { redirectTo: `/t/${tenantId}/menu/options` };
    },
    (e) => ({ error: e.message, fields: e.fields && remapRows(e.fields, "options", rows) }),
  );
}

export async function archiveGroupAction(tenantId: string, groupId: string): Promise<ActionResult & { redirectTo?: string }> {
  return asMember<ActionResult & { redirectTo?: string }>(
    tenantId,
    async (ctx) => (await archiveModifierGroup(pools().router, ctx, groupId), { redirectTo: `/t/${tenantId}/menu/options` }),
    (e) => ({ error: e.message }),
  );
}

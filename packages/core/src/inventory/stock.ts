// Inventory stock (ADR-023, slice A): ingredients, stock per branch, and the permanent stock
// history. Every change is a new row in app.stock_movements; the balance row in
// app.ingredient_stock is locked while it changes, so two entries at once never lose one.
// Cost is a weighted average per base unit, kept with 6 decimals of a minor unit.
import type pg from "pg";
import { z } from "zod";
import { invalid, nameSchema, parse, UUID, type Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import { MAX_MINOR } from "../money";
import { branchScope } from "../orders/payments";
import {
  BASE_UNITS, fitsUnit, isEntryUnit, MAX_QUANTITY, toBase, WASTE_REASONS, type BaseUnit, type EntryUnit, type WasteReason,
} from "./units";

export { WASTE_REASONS, type WasteReason };

export type IngredientKind = "purchased" | "prepared";
export type MovementKind = "purchase" | "waste" | "count" | "sale" | "batch_use" | "batch_make";

export type InventoryBranch = { id: string; name: string };

export type StockRow = {
  id: string;
  name: string;
  unit: BaseUnit;
  kind: IngredientKind;
  archived: boolean;
  /** In base units; may be negative when more was used than recorded. */
  quantity: number;
  /** Minor units per base unit (fractional). */
  avgUnitCost: number;
  /** Stock value at average cost, whole minor units; 0 when stock is zero or below. */
  valueMinor: number;
  lastMovementAt: Date | null;
};

export type StockMovement = {
  id: string;
  kind: MovementKind;
  quantity: number;
  unitCost: number;
  valueMinor: number;
  balanceAfter: number;
  wasteReason: WasteReason | null;
  supplier: string | null;
  note: string | null;
  orderId: string | null;
  createdBy: string;
  createdAt: Date;
};

export type StockList = {
  currency: string;
  branches: InventoryBranch[];
  branchId: string;
  rows: StockRow[];
  totalValueMinor: number;
  canManage: boolean;
};

export type IngredientDetail = {
  currency: string;
  branches: InventoryBranch[];
  branchId: string;
  ingredient: { id: string; name: string; unit: BaseUnit; kind: IngredientKind; archived: boolean };
  stock: { quantity: number; avgUnitCost: number; valueMinor: number };
  movements: StockMovement[];
  canManage: boolean;
  canWaste: boolean;
};

type Deps = { router: DeploymentRouter; platform: pg.Pool };

const MAX_HISTORY = 200;
const ingredientNotFound = () => new AppError("NOT_FOUND", "Ingredient not found.");
const branchNotFound = () => new AppError("NOT_FOUND", "Branch not found.");

function read<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "inventory.read");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}

function write<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "inventory.manage");
  return withinLimits(tenantTransaction(router.poolFor(ctx), ctx, work));
}

// A balance or cost past the database's limits (a check constraint, 23514) is a typing
// mistake such as an extra zero; say so instead of failing.
async function withinLimits<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (e) {
    if (typeof e === "object" && e !== null && (e as { code?: string }).code === "23514") {
      throw invalid({ quantity: "That would take the stock or its cost past the limit. Check the amount." });
    }
    throw e;
  }
}

async function currencyOf(db: Db, ctx: TenantContext): Promise<string> {
  const row = (await db.query<{ currency: string }>("select currency from app.business_settings where tenant_id = $1", [ctx.tenantId])).rows[0];
  if (!row) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
  return row.currency;
}

/** The person's live branches, oldest first. */
async function branchesFor(db: Db, ctx: TenantContext): Promise<InventoryBranch[]> {
  return (await db.query<InventoryBranch>(
    `select id, name from app.branches
      where tenant_id = $1 and ($2::uuid[] is null or id = any($2))
      order by created_at, id`,
    [ctx.tenantId, branchScope(ctx)])).rows;
}

/** The chosen branch if the person can reach it, else their first branch. */
function pickBranch(branches: InventoryBranch[], branchId: unknown): string {
  if (branchId === undefined || branchId === null || branchId === "") {
    const first = branches[0];
    if (!first) throw branchNotFound();
    return first.id;
  }
  if (typeof branchId !== "string" || !branches.some((b) => b.id === branchId)) throw branchNotFound();
  return branchId;
}

const value = (quantity: number, avg: number) => (quantity > 0 ? Math.round(quantity * avg) : 0);

// ---------------------------------------------------------------------------------------------
// Reads

export async function listStock(
  router: DeploymentRouter, ctx: TenantContext, filter: { branchId?: string | null; archived?: boolean } = {},
): Promise<StockList> {
  return read(router, ctx, async (db) => {
    const branches = await branchesFor(db, ctx);
    const branchId = pickBranch(branches, filter.branchId);
    const { rows } = await db.query<{
      id: string; name: string; unit: BaseUnit; kind: IngredientKind; archived: boolean;
      quantity: string | null; avg: string | null; last: Date | null;
    }>(
      `select i.id, i.name, i.unit, i.kind, i.archived_at is not null as archived,
              s.quantity::text as quantity, s.avg_unit_cost::text as avg,
              (select max(m.created_at) from app.stock_movements m
                where m.tenant_id = i.tenant_id and m.ingredient_id = i.id and m.branch_id = $2) as last
         from app.ingredients i
         left join app.ingredient_stock s on s.tenant_id = i.tenant_id and s.ingredient_id = i.id and s.branch_id = $2
        where i.tenant_id = $1 and (i.archived_at is not null) = $3
        order by lower(i.name), i.id`,
      [ctx.tenantId, branchId, filter.archived === true]);
    const list = rows.map((r): StockRow => {
      const quantity = Number(r.quantity ?? 0);
      const avgUnitCost = Number(r.avg ?? 0);
      return {
        id: r.id, name: r.name, unit: r.unit, kind: r.kind, archived: r.archived,
        quantity, avgUnitCost, valueMinor: value(quantity, avgUnitCost), lastMovementAt: r.last,
      };
    });
    return {
      currency: await currencyOf(db, ctx), branches, branchId, rows: list,
      totalValueMinor: list.reduce((sum, r) => sum + r.valueMinor, 0),
      canManage: ctx.permissions.has("inventory.manage"),
    };
  });
}

export async function getIngredient(
  { router, platform }: Deps, ctx: TenantContext, ingredientId: unknown, filter: { branchId?: string | null } = {},
): Promise<IngredientDetail> {
  if (typeof ingredientId !== "string" || !UUID.test(ingredientId)) throw ingredientNotFound();
  const found = await read(router, ctx, async (db) => {
    const { rows: [i] } = await db.query<{ id: string; name: string; unit: BaseUnit; kind: IngredientKind; archived: boolean }>(
      `select id, name, unit, kind, archived_at is not null as archived from app.ingredients where tenant_id = $1 and id = $2`,
      [ctx.tenantId, ingredientId]);
    if (!i) throw ingredientNotFound();
    const branches = await branchesFor(db, ctx);
    const branchId = pickBranch(branches, filter.branchId);
    const { rows: [s] } = await db.query<{ quantity: string; avg: string }>(
      `select quantity::text as quantity, avg_unit_cost::text as avg from app.ingredient_stock
        where tenant_id = $1 and branch_id = $2 and ingredient_id = $3`,
      [ctx.tenantId, branchId, ingredientId]);
    const { rows: moves } = await db.query<{
      id: string; kind: MovementKind; quantity: string; unit_cost: string; value_minor: string; balance_after: string;
      waste_reason: WasteReason | null; supplier: string | null; note: string | null; order_id: string | null;
      created_by: string; created_at: Date;
    }>(
      `select id, kind, quantity::text, unit_cost::text, value_minor::text, balance_after::text, waste_reason,
              supplier, note, order_id, created_by, created_at
         from app.stock_movements
        where tenant_id = $1 and ingredient_id = $2 and branch_id = $3
        order by created_at desc, id desc limit ${MAX_HISTORY}`,
      [ctx.tenantId, ingredientId, branchId]);
    return { i, branches, branchId, s, moves, currency: await currencyOf(db, ctx) };
  });

  // Who made each entry: email of a member of this business, else "Staff".
  const ids = [...new Set(found.moves.map((m) => m.created_by))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { rows } = await platform.query<{ id: string; email: string | null }>(
      `select i.id, i.email from platform.identities i
         join platform.tenant_memberships m on m.identity_id = i.id and m.tenant_id = $1
        where i.id = any($2)`,
      [ctx.tenantId, ids]);
    for (const r of rows) if (r.email) names.set(r.id, r.email);
  }

  const quantity = Number(found.s?.quantity ?? 0);
  const avgUnitCost = Number(found.s?.avg ?? 0);
  return {
    currency: found.currency,
    branches: found.branches,
    branchId: found.branchId,
    ingredient: found.i,
    stock: { quantity, avgUnitCost, valueMinor: value(quantity, avgUnitCost) },
    movements: found.moves.map((m) => ({
      id: m.id, kind: m.kind, quantity: Number(m.quantity), unitCost: Number(m.unit_cost), valueMinor: Number(m.value_minor),
      balanceAfter: Number(m.balance_after), wasteReason: m.waste_reason, supplier: m.supplier, note: m.note,
      orderId: m.order_id, createdBy: names.get(m.created_by) ?? "Staff", createdAt: m.created_at,
    })),
    canManage: ctx.permissions.has("inventory.manage"),
    canWaste: ctx.permissions.has("inventory.manage") || ctx.permissions.has("inventory.waste"),
  };
}

// ---------------------------------------------------------------------------------------------
// Ingredients

const ingredientSchema = z.object({
  name: nameSchema(80),
  unit: z.enum(BASE_UNITS as [BaseUnit, ...BaseUnit[]], { error: "Choose how it's measured." }),
  kind: z.enum(["purchased", "prepared"], { error: "Choose whether you buy it or make it." }),
});

const isNameTaken = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "23505" &&
  (e as { constraint?: string }).constraint === "ingredients_live_name";

const nameTaken = () => invalid({ name: "An ingredient with this name already exists." });

export async function createIngredient(
  router: DeploymentRouter, ctx: TenantContext, input: { name: string; unit: string; kind: string },
): Promise<{ id: string }> {
  const data = parse(ingredientSchema, input);
  try {
    return await write(router, ctx, async (db) => {
      const { rows: [row] } = await db.query<{ id: string }>(
        `insert into app.ingredients (tenant_id, name, unit, kind) values ($1, $2, $3, $4) returning id`,
        [ctx.tenantId, data.name, data.unit, data.kind]);
      return { id: row!.id };
    });
  } catch (e) {
    if (isNameTaken(e)) throw nameTaken();
    throw e;
  }
}

/** Only the name changes: the unit is fixed once stock is recorded in it. */
export async function renameIngredient(
  router: DeploymentRouter, ctx: TenantContext, ingredientId: unknown, input: { name: string },
): Promise<void> {
  if (typeof ingredientId !== "string" || !UUID.test(ingredientId)) throw ingredientNotFound();
  const { name } = parse(z.object({ name: nameSchema(80) }), input);
  try {
    await write(router, ctx, async (db) => {
      const { rowCount } = await db.query(
        `update app.ingredients set name = $3, updated_at = now() where tenant_id = $1 and id = $2`,
        [ctx.tenantId, ingredientId, name]);
      if (!rowCount) throw ingredientNotFound();
    });
  } catch (e) {
    if (isNameTaken(e)) throw nameTaken();
    throw e;
  }
}

/** Archived ingredients keep their history but take no new entries. Restoring needs a free name. */
export async function setIngredientArchived(
  router: DeploymentRouter, ctx: TenantContext, ingredientId: unknown, archived: boolean,
): Promise<void> {
  if (typeof ingredientId !== "string" || !UUID.test(ingredientId)) throw ingredientNotFound();
  try {
    await write(router, ctx, async (db) => {
      const { rowCount } = await db.query(
        `update app.ingredients set archived_at = case when $3 then coalesce(archived_at, now()) end, updated_at = now()
          where tenant_id = $1 and id = $2`,
        [ctx.tenantId, ingredientId, archived]);
      if (!rowCount) throw ingredientNotFound();
    });
  } catch (e) {
    if (isNameTaken(e)) throw invalid({ form: "Another ingredient now uses this name. Rename one of them first." });
    throw e;
  }
}

// ---------------------------------------------------------------------------------------------
// Stock entries

type EntryBase = { ingredientId: string; branchId: string; quantity: number; unit: string; note?: string | null };

const optionalText = (max: number, message: string) =>
  z.string().trim().max(max, message).transform((v) => (v === "" ? null : v)).nullable().optional()
    .transform((v) => v ?? null);

const noteSchema = optionalText(300, "Use at most 300 characters.");

/** Validates the typed quantity and unit for this ingredient and converts to base units. */
function baseQuantity(quantity: unknown, unit: unknown, base: BaseUnit, allowZero: boolean): number {
  const message = allowZero ? "Enter the amount you counted." : "Enter an amount above zero.";
  if (!isEntryUnit(unit) || !fitsUnit(unit as EntryUnit, base)) throw invalid({ unit: "Choose a unit that fits this ingredient." });
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || quantity < 0) throw invalid({ quantity: message });
  const q = toBase(quantity, unit as EntryUnit);
  if (q > MAX_QUANTITY) throw invalid({ quantity: "That amount is too large." });
  if (!allowZero && q <= 0) throw invalid({ quantity: message });
  return q;
}

type Locked = { unit: BaseUnit; quantity: number; avg: number; avgText: string };

/**
 * Checks the ingredient is live and the branch is reachable, then locks (creating if needed)
 * the stock row for this branch.
 */
async function lockStock(db: Db, ctx: TenantContext, ingredientId: unknown, branchId: unknown): Promise<Locked> {
  if (typeof ingredientId !== "string" || !UUID.test(ingredientId)) throw ingredientNotFound();
  if (typeof branchId !== "string" || !UUID.test(branchId)) throw branchNotFound();
  const { rows: [i] } = await db.query<{ unit: BaseUnit; archived: boolean }>(
    `select unit, archived_at is not null as archived from app.ingredients where tenant_id = $1 and id = $2`,
    [ctx.tenantId, ingredientId]);
  if (!i) throw ingredientNotFound();
  if (i.archived) throw invalid({ form: "This ingredient is archived. Restore it to record stock." });
  const { rows: [b] } = await db.query(
    `select 1 from app.branches where tenant_id = $1 and id = $2 and ($3::uuid[] is null or id = any($3))`,
    [ctx.tenantId, branchId, branchScope(ctx)]);
  if (!b) throw branchNotFound();
  await db.query(
    `insert into app.ingredient_stock (tenant_id, branch_id, ingredient_id) values ($1, $2, $3) on conflict do nothing`,
    [ctx.tenantId, branchId, ingredientId]);
  const { rows: [s] } = await db.query<{ quantity: string; avg: string }>(
    `select quantity::text as quantity, avg_unit_cost::text as avg from app.ingredient_stock
      where tenant_id = $1 and branch_id = $2 and ingredient_id = $3 for update`,
    [ctx.tenantId, branchId, ingredientId]);
  return { unit: i.unit, quantity: Number(s!.quantity), avg: Number(s!.avg), avgText: s!.avg };
}

type Recorded = { movementId: string; quantity: number; avgUnitCost: number };

async function insertMovement(db: Db, ctx: TenantContext, m: {
  branchId: string; ingredientId: string; kind: MovementKind; quantity: string; unitCost: string; valueMinor: string;
  balanceAfter: string; wasteReason?: WasteReason | null; supplier?: string | null; note: string | null;
}): Promise<string> {
  const { rows: [row] } = await db.query<{ id: string }>(
    `insert into app.stock_movements
       (tenant_id, branch_id, ingredient_id, kind, quantity, unit_cost, value_minor, balance_after, waste_reason, supplier, note, created_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) returning id`,
    [ctx.tenantId, m.branchId, m.ingredientId, m.kind, m.quantity, m.unitCost, m.valueMinor, m.balanceAfter,
      m.wasteReason ?? null, m.supplier ?? null, m.note, ctx.actorId]);
  return row!.id;
}

const purchaseSchema = z.object({
  totalMinor: z.number({ error: "Enter what you paid." }).int("Enter what you paid.").min(0, "Enter what you paid.")
    .max(MAX_MINOR, "That amount is too large."),
  supplier: optionalText(120, "Use at most 120 characters."),
  note: noteSchema,
});

/**
 * Stock bought: adds the quantity and moves the average cost toward this price. If stock was
 * zero or below, the new average is simply this purchase's price.
 */
export async function recordPurchase(
  router: DeploymentRouter, ctx: TenantContext,
  input: EntryBase & { totalMinor: number; supplier?: string | null },
): Promise<Recorded> {
  const extra = parse(purchaseSchema, { totalMinor: input.totalMinor, supplier: input.supplier, note: input.note });
  return write(router, ctx, async (db) => {
    const stock = await lockStock(db, ctx, input.ingredientId, input.branchId);
    const q = baseQuantity(input.quantity, input.unit, stock.unit, false);
    const { rows: [s] } = await db.query<{ quantity: string; avg: string; unit_cost: string }>(
      `update app.ingredient_stock
          set avg_unit_cost = round(case when quantity <= 0 then $4::numeric / $5::numeric
                                         else (quantity * avg_unit_cost + $4::numeric) / (quantity + $5::numeric) end, 6),
              quantity = quantity + $5::numeric, updated_at = now()
        where tenant_id = $1 and branch_id = $2 and ingredient_id = $3
        returning quantity::text as quantity, avg_unit_cost::text as avg, round($4::numeric / $5::numeric, 6)::text as unit_cost`,
      [ctx.tenantId, input.branchId, input.ingredientId, extra.totalMinor, String(q)]);
    const movementId = await insertMovement(db, ctx, {
      branchId: input.branchId, ingredientId: input.ingredientId, kind: "purchase", quantity: String(q),
      unitCost: s!.unit_cost, valueMinor: String(extra.totalMinor), balanceAfter: s!.quantity,
      supplier: extra.supplier, note: extra.note,
    });
    return { movementId, quantity: Number(s!.quantity), avgUnitCost: Number(s!.avg) };
  });
}

const wasteSchema = z.object({
  reason: z.enum(WASTE_REASONS as [WasteReason, ...WasteReason[]], { error: "Choose a reason." }),
  note: noteSchema,
});

/** Stock thrown away. Kitchen staff may record this (inventory.waste). Valued at average cost. */
export async function recordWaste(
  router: DeploymentRouter, ctx: TenantContext, input: EntryBase & { reason: string },
): Promise<Recorded> {
  if (!ctx.permissions.has("inventory.manage")) requirePermission(ctx, "inventory.waste");
  const extra = parse(wasteSchema, { reason: input.reason, note: input.note });
  return withinLimits(tenantTransaction(router.poolFor(ctx), ctx, async (db) => {
    const stock = await lockStock(db, ctx, input.ingredientId, input.branchId);
    const q = baseQuantity(input.quantity, input.unit, stock.unit, false);
    return takeOut(db, ctx, input, stock, -q, "waste", { wasteReason: extra.reason, note: extra.note });
  }));
}

/** A physical count: records the difference from the expected balance, valued at average cost. */
export async function recordCount(
  router: DeploymentRouter, ctx: TenantContext, input: EntryBase,
): Promise<Recorded & { difference: number }> {
  const note = parse(z.object({ note: noteSchema }), { note: input.note }).note;
  return write(router, ctx, async (db) => {
    const stock = await lockStock(db, ctx, input.ingredientId, input.branchId);
    const counted = baseQuantity(input.quantity, input.unit, stock.unit, true);
    const difference = Math.round((counted - stock.quantity) * 1000) / 1000;
    const recorded = await takeOut(db, ctx, input, stock, difference, "count", { note });
    return { ...recorded, difference };
  });
}

/** Applies a signed change at the current average cost (waste and counts). */
async function takeOut(
  db: Db, ctx: TenantContext, input: EntryBase, stock: Locked, change: number, kind: "waste" | "count",
  extra: { wasteReason?: WasteReason; note: string | null },
): Promise<Recorded> {
  const { rows: [s] } = await db.query<{ quantity: string; value: string }>(
    `update app.ingredient_stock set quantity = quantity + $4::numeric, updated_at = now()
      where tenant_id = $1 and branch_id = $2 and ingredient_id = $3
      returning quantity::text as quantity, round($4::numeric * avg_unit_cost)::text as value`,
    [ctx.tenantId, input.branchId, input.ingredientId, String(change)]);
  const movementId = await insertMovement(db, ctx, {
    branchId: input.branchId, ingredientId: input.ingredientId, kind, quantity: String(change),
    unitCost: stock.avgText, valueMinor: s!.value, balanceAfter: s!.quantity,
    wasteReason: extra.wasteReason ?? null, note: extra.note,
  });
  return { movementId, quantity: Number(s!.quantity), avgUnitCost: stock.avg };
}

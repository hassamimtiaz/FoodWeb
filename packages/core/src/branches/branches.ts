// Branches for restaurant staff (spec 9.2, 11.2, 12.3 PUT /branches/{id}/hours; M3 BR-001):
// ordering settings, weekly hours and closures. Needs `branch.manage` (owner, branch manager);
// a branch manager only reaches the branches assigned to them, and any other branch is
// "not found" so its existence isn't revealed.
import { z } from "zod";
import { invalid, nameSchema, parse, priceSchema, UUID, type Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import { addDays, checkWeek, closureForDates, closesNextDay, localTime, type Slot, type Weekday } from "./schedule";

export type AdminClosure = { id: string; startsAt: Date; endsAt: Date; reason: string | null };
export type AdminBranch = {
  id: string;
  name: string;
  slug: string;
  address: string | null;
  active: boolean;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  minOrderMinor: number;
  deliveryFeeMinor: number;
  orderingPaused: boolean;
  hours: Slot[];
  /** Closures that haven't ended yet, soonest first. */
  closures: AdminClosure[];
};
export type BranchSettingsInput = {
  name: string;
  address: string;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  minOrderMinor: number;
  deliveryFeeMinor: number;
  orderingPaused: boolean;
};
export type ClosureInput = { from: string; to: string; reason: string };

const notFound = () => new AppError("NOT_FOUND", "Branch not found.");
const inScope = (ctx: TenantContext, branchId: string) =>
  ctx.allowedBranchIds === "all" || ctx.allowedBranchIds.includes(branchId);

function manage<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "branch.manage");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}

/** Locks the branch for this change; refuses branches outside the person's scope. */
async function lockBranch(db: Db, ctx: TenantContext, branchId: string): Promise<void> {
  if (!UUID.test(branchId) || !inScope(ctx, branchId)) throw notFound();
  const { rowCount } = await db.query("select 1 from app.branches where tenant_id = $1 and id = $2 for update", [ctx.tenantId, branchId]);
  if (!rowCount) throw notFound();
}

async function timeZone(db: Db, ctx: TenantContext): Promise<string> {
  const row = (await db.query<{ timezone: string }>("select timezone from app.business_settings where tenant_id = $1", [ctx.tenantId])).rows[0];
  if (!row) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
  return row.timezone;
}

const time = (t: string) => t.slice(0, 5); // Postgres returns "HH:MM:SS"

/** Branches with hours and coming closures; no permission check (callers check). Also used by the dashboard. */
export async function loadBranches(db: Db, ctx: TenantContext, branchIds: string[] | "all"): Promise<AdminBranch[]> {
  const scope = branchIds === "all" ? null : branchIds;
  const branches = (await db.query(
    `select id, name, slug, address, active, pickup_enabled, delivery_enabled, min_order_minor::float8 as min_order,
            delivery_fee_minor::float8 as delivery_fee, ordering_paused
       from app.branches where tenant_id = $1 and ($2::uuid[] is null or id = any($2)) order by created_at, name`,
    [ctx.tenantId, scope],
  )).rows;
  const ids = branches.map((b) => b.id);
  const hours = (await db.query(
    `select branch_id, weekday, opens_at::text as opens, closes_at::text as closes
       from app.branch_hours where tenant_id = $1 and branch_id = any($2) order by weekday, opens_at`,
    [ctx.tenantId, ids],
  )).rows;
  const closures = (await db.query(
    `select id, branch_id, starts_at, ends_at, reason from app.branch_closures
      where tenant_id = $1 and branch_id = any($2) and ends_at > now() order by starts_at`,
    [ctx.tenantId, ids],
  )).rows;
  return branches.map((b) => ({
    id: b.id, name: b.name, slug: b.slug, address: b.address, active: b.active, pickupEnabled: b.pickup_enabled,
    deliveryEnabled: b.delivery_enabled, minOrderMinor: b.min_order, deliveryFeeMinor: b.delivery_fee, orderingPaused: b.ordering_paused,
    hours: hours.filter((h) => h.branch_id === b.id).map((h) => ({ weekday: h.weekday as Weekday, opens: time(h.opens), closes: time(h.closes) })),
    closures: closures.filter((c) => c.branch_id === b.id).map((c) => ({ id: c.id, startsAt: c.starts_at, endsAt: c.ends_at, reason: c.reason })),
  }));
}

/** Branches this person manages, with their hours and coming closures. */
export async function listBranches(router: DeploymentRouter, ctx: TenantContext): Promise<AdminBranch[]> {
  return manage(router, ctx, (db) => loadBranches(db, ctx, ctx.allowedBranchIds === "all" ? "all" : [...ctx.allowedBranchIds]));
}

export async function getBranch(router: DeploymentRouter, ctx: TenantContext, branchId: string): Promise<AdminBranch> {
  requirePermission(ctx, "branch.manage");
  if (!UUID.test(branchId) || !inScope(ctx, branchId)) throw notFound();
  const [branch] = await manage(router, ctx, (db) => loadBranches(db, ctx, [branchId]));
  if (!branch) throw notFound();
  return branch;
}

const MONEY = "Enter an amount of zero or more.";
const settingsSchema = z
  .object({
    name: nameSchema(100),
    address: z.string().trim().max(300, "Use at most 300 characters."),
    pickupEnabled: z.boolean(),
    deliveryEnabled: z.boolean(),
    minOrderMinor: priceSchema(MONEY).min(0, MONEY),
    deliveryFeeMinor: priceSchema(MONEY).min(0, MONEY),
    orderingPaused: z.boolean(),
  })
  .superRefine((b, ctx) => {
    if (!b.pickupEnabled && !b.deliveryEnabled) {
      ctx.addIssue({ code: "custom", path: ["pickupEnabled"], message: "Turn on pickup, delivery or both." });
    }
  });

/** Name, address and how this branch takes orders. */
export async function updateBranch(router: DeploymentRouter, ctx: TenantContext, branchId: string, input: BranchSettingsInput): Promise<void> {
  requirePermission(ctx, "branch.manage");
  const v = parse(settingsSchema, input);
  await manage(router, ctx, async (db) => {
    await lockBranch(db, ctx, branchId);
    await db.query(
      `update app.branches
          set name = $3, address = $4, pickup_enabled = $5, delivery_enabled = $6, min_order_minor = $7,
              delivery_fee_minor = $8, ordering_paused = $9, updated_at = now()
        where tenant_id = $1 and id = $2`,
      [ctx.tenantId, branchId, v.name, v.address || null, v.pickupEnabled, v.deliveryEnabled, v.minOrderMinor, v.deliveryFeeMinor, v.orderingPaused],
    );
  });
}

/** Replaces the branch's whole week of opening hours. An empty week means always closed. */
export async function saveBranchHours(router: DeploymentRouter, ctx: TenantContext, branchId: string, slots: Slot[]): Promise<void> {
  requirePermission(ctx, "branch.manage");
  if (!Array.isArray(slots) || slots.length > 7 * 4 + 1) throw invalid({ days: "Too many opening times." });
  const clean = slots.map((s) => ({ weekday: Number(s?.weekday) as Weekday, opens: String(s?.opens ?? ""), closes: String(s?.closes ?? "") }));
  const errors = checkWeek(clean);
  if (Object.keys(errors).length > 0) throw invalid(errors);

  await manage(router, ctx, async (db) => {
    await lockBranch(db, ctx, branchId);
    await db.query("delete from app.branch_hours where tenant_id = $1 and branch_id = $2", [ctx.tenantId, branchId]);
    for (const s of clean) {
      await db.query(
        `insert into app.branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at, closes_next_day)
         values ($1, $2, $3, $4, $5, $6)`,
        [ctx.tenantId, branchId, s.weekday, s.opens, s.closes, closesNextDay(s)],
      );
    }
  });
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const realDate = (d: string) => DATE.test(d) && addDays(d, 0) === d;

/** Closes the branch for whole local days, from `from` to `to` inclusive. */
export async function addClosure(router: DeploymentRouter, ctx: TenantContext, branchId: string, input: ClosureInput): Promise<AdminClosure> {
  requirePermission(ctx, "branch.manage");
  const from = String(input.from ?? "");
  const to = String(input.to ?? "") || from;
  const reason = String(input.reason ?? "").trim();
  const fields: Record<string, string> = {};
  if (!realDate(from)) fields.from = "Pick the first closed day.";
  if (!realDate(to)) fields.to = "Pick the last closed day.";
  if (reason.length > 100) fields.reason = "Use at most 100 characters.";
  if (Object.keys(fields).length > 0) throw invalid(fields);
  if (to < from) throw invalid({ to: "The last day can't be before the first." });

  return manage(router, ctx, async (db) => {
    await lockBranch(db, ctx, branchId);
    const zone = await timeZone(db, ctx);
    if (from < localTime(new Date(), zone).date) throw invalid({ from: "Pick today or a later day." });
    if (to > addDays(from, 365)) throw invalid({ to: "A closure can last at most a year." });
    const { startsAt, endsAt } = closureForDates(from, to, zone);
    const overlap = await db.query(
      `select 1 from app.branch_closures where tenant_id = $1 and branch_id = $2 and starts_at < $4 and ends_at > $3`,
      [ctx.tenantId, branchId, startsAt, endsAt],
    );
    if (overlap.rowCount) throw invalid({ from: "These days overlap another closure." });
    const row = (await db.query(
      `insert into app.branch_closures (tenant_id, branch_id, starts_at, ends_at, reason, created_by)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [ctx.tenantId, branchId, startsAt, endsAt, reason || null, ctx.actorId],
    )).rows[0]!;
    return { id: row.id, startsAt, endsAt, reason: reason || null };
  });
}

/** Cancels a planned or current closure. */
export async function removeClosure(router: DeploymentRouter, ctx: TenantContext, branchId: string, closureId: string): Promise<void> {
  requirePermission(ctx, "branch.manage");
  if (!UUID.test(closureId)) throw new AppError("NOT_FOUND", "Closure not found.");
  await manage(router, ctx, async (db) => {
    await lockBranch(db, ctx, branchId);
    const { rowCount } = await db.query(
      "delete from app.branch_closures where tenant_id = $1 and branch_id = $2 and id = $3", [ctx.tenantId, branchId, closureId],
    );
    if (!rowCount) throw new AppError("NOT_FOUND", "Closure not found.");
  });
}

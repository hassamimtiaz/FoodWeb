// Orders for restaurant staff (spec 11.3, 11.5, 12.3 /orders; M4 ORD-003, FE-004): the queue,
// one order, and moving it to its next status. Needs `order.read` to see orders; each step
// needs its own permission (see status.ts). A person only reaches orders in their branches;
// any other order, like another business's, is "not found" so its existence isn't revealed.
import type pg from "pg";
import { UUID, type Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import { addCashRefund, branchScope, lockOrder, markCashPaid, orderNotFound as notFound } from "./payments";
import {
  allowedSteps, canRecordCash, canRecordRefund, ORDER_STATUSES, QUEUE_TABS, seesCustomerDetails, stepsFrom,
  type OrderFulfillment, type OrderStatus, type OrderStep, type PaymentStatus, type QueueTab,
} from "./status";

export type StaffOrderSummary = {
  id: string;
  orderNumber: number;
  branchId: string;
  branchName: string;
  status: OrderStatus;
  fulfillment: OrderFulfillment;
  placedAt: Date;
  /** When the status last changed. */
  updatedAt: Date;
  customerName: string;
  itemCount: number;
  /** Null for staff who don't see totals (the kitchen). */
  totalMinor: number | null;
  /** Null for staff who don't see payments (the kitchen). */
  paymentStatus: PaymentStatus | null;
  currency: string;
};

export type OrderQueue = {
  tab: QueueTab;
  counts: Record<QueueTab, number>;
  orders: StaffOrderSummary[];
  /** Branches this person can see orders for, for the filter. */
  branches: { id: string; name: string }[];
  /** The branch filter in use, or null for all of the person's branches. */
  branchId: string | null;
  timezone: string;
};

export type StaffOrder = StaffOrderSummary & {
  version: number;
  note: string | null;
  /** Only for front-of-house staff; null for the kitchen. */
  customer: { phone: string; email: string | null; address: string | null } | null;
  /** Only for front-of-house staff; null for the kitchen. */
  money: {
    subtotalMinor: number; deliveryMinor: number; totalMinor: number; paymentStatus: PaymentStatus;
    /** When and by whom the cash was recorded as received. */
    paid: { at: Date; by: string } | null;
    /** When, by whom and why the cash was recorded as given back. */
    refund: { at: Date; by: string; reason: string; amountMinor: number } | null;
  } | null;
  /** Whether this person may record the cash as received, or as given back, now. */
  canRecordCash: boolean;
  canRecordRefund: boolean;
  items: { name: string; variantName: string | null; quantity: number; lineTotalMinor: number | null; options: { group: string; name: string }[] }[];
  timeline: { from: OrderStatus | null; to: OrderStatus; at: Date; by: string | null; reason: string | null }[];
  /** The steps this person may take now. */
  steps: OrderStep[];
  timezone: string;
};

export type OrderStatusChangeInput = {
  orderId: string;
  to: string;
  expectedVersion: number;
  reason?: string;
  /** Completing: also record the cash as received, in the same change. */
  cashReceived?: boolean;
  /** Cancelling a paid order: whether the cash was given back. Required for a paid order. */
  cashReturned?: boolean;
};

const MAX_QUEUE = 100;

function read<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "order.read");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}

async function timeZone(db: Db, ctx: TenantContext): Promise<string> {
  const row = (await db.query<{ timezone: string }>("select timezone from app.business_settings where tenant_id = $1", [ctx.tenantId])).rows[0];
  if (!row) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
  return row.timezone;
}

// Columns every order view needs. `$1` is the tenant. Also used by the dashboard.
export const SUMMARY_COLUMNS = `
  o.id, o.order_number::float8 as order_number, o.branch_id, b.name as branch_name, o.status, o.fulfillment_type,
  o.created_at, o.updated_at, o.customer_snapshot->>'name' as customer_name, o.total_minor::float8 as total, o.currency, o.payment_status,
  (select coalesce(sum(i.quantity), 0)::int from app.order_items i where i.tenant_id = o.tenant_id and i.order_id = o.id) as item_count`;

export type SummaryRow = {
  id: string; order_number: number; branch_id: string; branch_name: string; status: OrderStatus; fulfillment_type: OrderFulfillment;
  created_at: Date; updated_at: Date; customer_name: string; total: number; currency: string; item_count: number;
  payment_status: PaymentStatus;
};

export const toSummary = (r: SummaryRow, showMoney: boolean): StaffOrderSummary => ({
  id: r.id, orderNumber: r.order_number, branchId: r.branch_id, branchName: r.branch_name, status: r.status,
  fulfillment: r.fulfillment_type, placedAt: r.created_at, updatedAt: r.updated_at, customerName: r.customer_name ?? "",
  itemCount: r.item_count, totalMinor: showMoney ? r.total : null, paymentStatus: showMoney ? r.payment_status : null, currency: r.currency,
});

/**
 * The queue for one tab, with a count per tab. Open orders are oldest first, so the longest
 * waiting is on top; "Done today" is newest first and starts at midnight in the business's
 * time zone.
 */
export async function listOrders(
  router: DeploymentRouter, ctx: TenantContext, filter: { tab?: string; branchId?: string | null } = {}, now: Date = new Date(),
): Promise<OrderQueue> {
  const tab = QUEUE_TABS.find((t) => t.key === filter.tab) ?? QUEUE_TABS[0]!;
  return read(router, ctx, async (db) => {
    const timezone = await timeZone(db, ctx);
    const branches = (await db.query<{ id: string; name: string }>(
      `select id, name from app.branches where tenant_id = $1 and ($2::uuid[] is null or id = any($2)) order by created_at, name`,
      [ctx.tenantId, branchScope(ctx)])).rows;

    let branchId: string | null = null;
    if (filter.branchId) {
      if (!branches.some((b) => b.id === filter.branchId)) throw new AppError("NOT_FOUND", "Branch not found.");
      branchId = filter.branchId;
    }
    const ids = branchId ? [branchId] : branches.map((b) => b.id);
    // Midnight today in the business's time zone, as an instant.
    const dayStart = "date_trunc('day', $3::timestamptz at time zone $4) at time zone $4";
    const done = QUEUE_TABS.find((t) => t.key === "done")!.statuses;

    const { rows: countRows } = await db.query<{ status: OrderStatus; n: number }>(
      `select status, count(*)::int as n from app.orders
        where tenant_id = $1 and branch_id = any($2) and (status <> all($5) or updated_at >= ${dayStart})
        group by status`,
      [ctx.tenantId, ids, now, timezone, done]);
    const counts = Object.fromEntries(QUEUE_TABS.map((t) => [
      t.key, countRows.filter((r) => t.statuses.includes(r.status)).reduce((sum, r) => sum + r.n, 0),
    ])) as Record<QueueTab, number>;

    const isDone = tab.key === "done";
    const from = `from app.orders o join app.branches b on b.tenant_id = o.tenant_id and b.id = o.branch_id
                  where o.tenant_id = $1 and o.branch_id = any($2) and o.status = any($5)`;
    const { rows } = isDone
      ? await db.query<SummaryRow>(
        `select ${SUMMARY_COLUMNS} ${from} and o.updated_at >= ${dayStart} order by o.updated_at desc, o.id limit ${MAX_QUEUE}`,
        [ctx.tenantId, ids, now, timezone, tab.statuses])
      // Same numbering as above; $3 and $4 aren't needed for open orders.
      : await db.query<SummaryRow>(
        `select ${SUMMARY_COLUMNS} ${from.replace("$5", "$3")} order by o.created_at, o.id limit ${MAX_QUEUE}`,
        [ctx.tenantId, ids, tab.statuses]);

    const showMoney = seesCustomerDetails(ctx.permissions);
    return { tab: tab.key, counts, orders: rows.map((r) => toSummary(r, showMoney)), branches, branchId, timezone };
  });
}

/**
 * One order with its items, timeline and the steps this person may take. `platform` names
 * the staff in the timeline; only members of this business are named.
 */
export async function getStaffOrder(router: DeploymentRouter, platform: pg.Pool, ctx: TenantContext, orderId: string): Promise<StaffOrder> {
  if (typeof orderId !== "string" || !UUID.test(orderId)) {
    requirePermission(ctx, "order.read");
    throw notFound();
  }
  const order = await read(router, ctx, async (db) => {
    const { rows: [o] } = await db.query<SummaryRow & {
      version: string; customer: { phone?: string; email?: string | null }; fulfillment: { address?: string | null; note?: string | null };
      subtotal: number; delivery: number;
    }>(
      `select ${SUMMARY_COLUMNS}, o.version::text as version, o.customer_snapshot as customer, o.fulfillment_snapshot as fulfillment,
              o.subtotal_minor::float8 as subtotal, o.delivery_minor::float8 as delivery
         from app.orders o join app.branches b on b.tenant_id = o.tenant_id and b.id = o.branch_id
        where o.tenant_id = $1 and o.id = $2 and ($3::uuid[] is null or o.branch_id = any($3))`,
      [ctx.tenantId, orderId, branchScope(ctx)]);
    if (!o) throw notFound();

    const items = (await db.query(
      `select i.name_snapshot, i.variant_snapshot, i.quantity, i.line_total_minor::float8 as line_total,
              coalesce(jsonb_agg(jsonb_build_object('group', m.group_name_snapshot, 'name', m.name_snapshot)
                                 order by m.group_name_snapshot, m.name_snapshot) filter (where m.id is not null), '[]') as options
         from app.order_items i
         left join app.order_item_modifiers m on m.tenant_id = i.tenant_id and m.order_item_id = i.id
        where i.tenant_id = $1 and i.order_id = $2
        group by i.tenant_id, i.id order by i.sort_order`,
      [ctx.tenantId, orderId])).rows;
    const history = (await db.query(
      `select from_status, to_status, actor_id, reason, occurred_at from app.order_status_history
        where tenant_id = $1 and order_id = $2 order by occurred_at, id`,
      [ctx.tenantId, orderId])).rows;
    const { rows: [payment] } = await db.query<{ recorded_at: Date | null; recorded_by: string | null }>(
      `select recorded_at, recorded_by from app.payments
        where tenant_id = $1 and order_id = $2 and method = 'cash' order by created_at limit 1`,
      [ctx.tenantId, orderId]);
    const { rows: [refund] } = await db.query<{ recorded_at: Date; recorded_by: string; reason: string; amount: number }>(
      `select recorded_at, recorded_by, reason, amount_minor::float8 as amount from app.refunds
        where tenant_id = $1 and order_id = $2 order by recorded_at limit 1`,
      [ctx.tenantId, orderId]);
    return { o, items, history, payment, refund, timezone: await timeZone(db, ctx) };
  });

  const actorIds = [...new Set([
    ...order.history.map((h) => h.actor_id), order.payment?.recorded_by, order.refund?.recorded_by,
  ].filter(Boolean))];
  const names = new Map<string, string>();
  if (actorIds.length) {
    const { rows } = await platform.query<{ id: string; email: string | null }>(
      `select i.id, i.email from platform.identities i
         join platform.tenant_memberships m on m.identity_id = i.id and m.tenant_id = $1
        where i.id = any($2)`,
      [ctx.tenantId, actorIds]);
    for (const r of rows) if (r.email) names.set(r.id, r.email);
  }

  const { o, payment, refund } = order;
  const front = seesCustomerDetails(ctx.permissions);
  const who = (id: string | null | undefined) => (id ? names.get(id) ?? "Staff" : "Staff");
  return {
    ...toSummary(o, front),
    version: Number(o.version),
    note: o.fulfillment.note ?? null,
    customer: front ? { phone: o.customer.phone ?? "", email: o.customer.email ?? null, address: o.fulfillment.address ?? null } : null,
    money: front ? {
      subtotalMinor: o.subtotal, deliveryMinor: o.delivery, totalMinor: o.total, paymentStatus: o.payment_status,
      paid: payment?.recorded_at ? { at: payment.recorded_at, by: who(payment.recorded_by) } : null,
      refund: refund ? { at: refund.recorded_at, by: who(refund.recorded_by), reason: refund.reason, amountMinor: refund.amount } : null,
    } : null,
    canRecordCash: front && canRecordCash(o.status, o.payment_status, ctx.permissions),
    canRecordRefund: front && canRecordRefund(o.status, o.payment_status, ctx.permissions),
    items: order.items.map((i) => ({
      name: i.name_snapshot, variantName: i.variant_snapshot, quantity: i.quantity, lineTotalMinor: front ? i.line_total : null, options: i.options,
    })),
    timeline: order.history.map((h) => ({
      from: h.from_status, to: h.to_status, at: h.occurred_at, reason: h.reason,
      // Null actor: the customer placed it. A former member shows as "Staff".
      by: h.actor_id ? names.get(h.actor_id) ?? "Staff" : null,
    })),
    steps: allowedSteps(o.status, o.fulfillment_type, ctx.permissions),
    timezone: order.timezone,
  };
}

/**
 * Moves an order to its next status (spec 11.5): locks it, checks the branch, the version the
 * screen last saw, the allowed step and its permission, then updates it and appends history
 * and an `order.status_changed` outbox event in one transaction. Completing can record the
 * cash in the same change; cancelling a paid order needs to say whether the cash was given
 * back, so the money is never quietly lost (spec 11.3).
 */
export async function changeOrderStatus(
  router: DeploymentRouter, ctx: TenantContext, input: OrderStatusChangeInput,
): Promise<{ status: OrderStatus; version: number; paymentStatus: PaymentStatus }> {
  requirePermission(ctx, "order.read");
  const { orderId, to, expectedVersion } = input ?? ({} as OrderStatusChangeInput);
  if (typeof orderId !== "string" || !UUID.test(orderId)) throw notFound();
  if (!ORDER_STATUSES.includes(to as OrderStatus)) throw new AppError("VALIDATION_FAILED", "That isn't a status an order can have.");
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1) {
    throw new AppError("VALIDATION_FAILED", "Reload the page and try again.");
  }
  const target = to as OrderStatus;
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";

  return tenantTransaction(router.poolFor(ctx), ctx, async (db) => {
    const order = await lockOrder(db, ctx, orderId);
    if (order.version !== expectedVersion) {
      throw new AppError("VERSION_CONFLICT", "This order was just updated by someone else. The latest is shown now.");
    }

    const step = stepsFrom(order.status, order.fulfillment).find((s) => s.to === target);
    if (!step) throw new AppError("VALIDATION_FAILED", "This order can't be moved to that status now.");
    requirePermission(ctx, step.permission);
    if (step.needsReason && (reason.length < 1 || reason.length > 500)) {
      throw new AppError("VALIDATION_FAILED", "Give a reason.", {
        reason: reason.length > 500 ? "Keep the reason under 500 characters." : "Say why.",
      });
    }
    const cashKept = target === "cancelled" && order.paymentStatus === "paid";
    if (cashKept && typeof input.cashReturned !== "boolean") {
      throw new AppError("VALIDATION_FAILED", "Cash was received for this order. Say whether it was given back.", {
        cashReturned: "Choose whether the cash was given back.",
      });
    }

    const { rows: [updated] } = await db.query<{ version: string }>(
      `update app.orders set status = $3, version = version + 1, updated_at = now()
        where tenant_id = $1 and id = $2 and version = $4 returning version::text as version`,
      [ctx.tenantId, order.id, target, expectedVersion]);
    // Can't happen while the row is locked; kept so a missed lock fails safely.
    if (!updated) throw new AppError("VERSION_CONFLICT", "This order was just updated by someone else. The latest is shown now.");
    const version = Number(updated.version);
    const from = order.status;
    order.status = target;
    order.version = version;

    await db.query(
      `insert into app.order_status_history (tenant_id, order_id, from_status, to_status, actor_id, reason)
       values ($1, $2, $3, $4, $5, $6)`,
      [ctx.tenantId, order.id, from, target, ctx.actorId, step.needsReason ? reason : null]);
    await db.query(
      `insert into app.outbox_events (tenant_id, type, aggregate_id, payload, dedupe_key)
       values ($1, 'order.status_changed', $2, $3, $4)`,
      [ctx.tenantId, order.id,
        JSON.stringify({ orderId: order.id, branchId: order.branchId, orderNumber: order.orderNumber, from, to: target, version }),
        `order.status_changed:${order.id}:${version}`]);

    if (target === "completed" && input.cashReceived === true) await markCashPaid(db, ctx, order);
    if (cashKept && input.cashReturned === true) await addCashRefund(db, ctx, order, reason, true);
    return { status: target, version, paymentStatus: order.paymentStatus };
  });
}

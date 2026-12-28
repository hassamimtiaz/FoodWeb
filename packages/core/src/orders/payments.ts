// Cash payments and refunds for restaurant staff (spec 11.3, 11.6, 12.3 POST
// /orders/{id}/cash-payments; M4 PAY-001). Cash is marked paid only when staff with
// `cash.record` confirm it arrived; who and when are kept. Cash given back is its own refund
// row (owner, admin or branch manager), so a cancelled order never quietly loses the money.
// Both are safe to repeat: a second press changes nothing.
import { UUID, type Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import { CASH_RECORDABLE, refundOwed, type OrderFulfillment, type OrderStatus, type PaymentStatus } from "./status";

export type LockedOrder = {
  id: string;
  status: OrderStatus;
  fulfillment: OrderFulfillment;
  version: number;
  branchId: string;
  orderNumber: number;
  paymentStatus: PaymentStatus;
};

export const orderNotFound = () => new AppError("NOT_FOUND", "Order not found.");

/** Null means every branch (owners and admins); otherwise only these. */
export const branchScope = (ctx: TenantContext): string[] | null =>
  ctx.allowedBranchIds === "all" ? null : [...ctx.allowedBranchIds];

/** Locks an order in the person's branches for this change; anything else is not found. */
export async function lockOrder(db: Db, ctx: TenantContext, orderId: unknown): Promise<LockedOrder> {
  if (typeof orderId !== "string" || !UUID.test(orderId)) throw orderNotFound();
  const { rows: [o] } = await db.query(
    `select id, status, fulfillment_type, version::text as version, branch_id, order_number::text as order_number, payment_status
       from app.orders where tenant_id = $1 and id = $2 and ($3::uuid[] is null or branch_id = any($3)) for update`,
    [ctx.tenantId, orderId, branchScope(ctx)]);
  if (!o) throw orderNotFound();
  return {
    id: o.id, status: o.status, fulfillment: o.fulfillment_type, version: Number(o.version), branchId: o.branch_id,
    orderNumber: Number(o.order_number), paymentStatus: o.payment_status,
  };
}

async function cashPayment(db: Db, ctx: TenantContext, orderId: string) {
  const { rows: [p] } = await db.query<{ id: string; status: string; amount: string; currency: string }>(
    `select id, status, amount_minor::text as amount, currency from app.payments
      where tenant_id = $1 and order_id = $2 and method = 'cash' order by created_at limit 1 for update`,
    [ctx.tenantId, orderId]);
  if (!p) throw new AppError("VALIDATION_FAILED", "This order has no cash payment to record.");
  return p;
}

/**
 * Marks the order's cash as received, inside the caller's transaction. Returns false when it
 * was already recorded, so a repeat changes nothing.
 */
export async function markCashPaid(db: Db, ctx: TenantContext, order: LockedOrder): Promise<boolean> {
  requirePermission(ctx, "cash.record");
  if (order.paymentStatus === "paid" || order.paymentStatus === "refunded") return false;
  if (!CASH_RECORDABLE.has(order.status)) {
    throw new AppError("VALIDATION_FAILED", order.status === "placed"
      ? "Accept the order before recording cash."
      : "Cash can't be recorded for an order that was turned down.");
  }
  const payment = await cashPayment(db, ctx, order.id);
  await db.query(
    "update app.payments set status = 'paid', recorded_by = $3, recorded_at = now() where tenant_id = $1 and id = $2",
    [ctx.tenantId, payment.id, ctx.actorId]);
  await db.query("update app.orders set payment_status = 'paid' where tenant_id = $1 and id = $2", [ctx.tenantId, order.id]);
  await db.query(
    `insert into app.outbox_events (tenant_id, type, aggregate_id, payload, dedupe_key)
     values ($1, 'payment.recorded', $2, $3, $4)`,
    [ctx.tenantId, order.id,
      JSON.stringify({ orderId: order.id, branchId: order.branchId, orderNumber: order.orderNumber, paymentId: payment.id,
        amountMinor: Number(payment.amount), currency: payment.currency }),
      `payment.recorded:${payment.id}`]);
  order.paymentStatus = "paid";
  return true;
}

export const reasonText = (reason: unknown) => (typeof reason === "string" ? reason.trim() : "");

/**
 * Records the full cash amount as given back, inside the caller's transaction. Only for a
 * cancelled order whose cash was kept, unless `cancelling` (the same transaction cancels it).
 * Returns false when it was already recorded.
 */
export async function addCashRefund(db: Db, ctx: TenantContext, order: LockedOrder, reason: string, cancelling = false): Promise<boolean> {
  requirePermission(ctx, "order.manage");
  if (order.paymentStatus === "refunded") return false;
  if (order.paymentStatus !== "paid" || (!cancelling && !refundOwed(order.status, order.paymentStatus))) {
    throw new AppError("VALIDATION_FAILED", "Cash can only be given back for a cancelled order that was paid.");
  }
  if (reason.length < 1 || reason.length > 500) {
    throw new AppError("VALIDATION_FAILED", "Give a reason.", { reason: reason.length > 500 ? "Keep the reason under 500 characters." : "Say why." });
  }
  const payment = await cashPayment(db, ctx, order.id);
  const { rowCount } = await db.query(
    `insert into app.refunds (tenant_id, payment_id, order_id, method, amount_minor, currency, reason, recorded_by)
     values ($1, $2, $3, 'cash', $4, $5, $6, $7) on conflict (tenant_id, payment_id) do nothing`,
    [ctx.tenantId, payment.id, order.id, payment.amount, payment.currency, reason, ctx.actorId]);
  if (!rowCount) return false;
  await db.query("update app.orders set payment_status = 'refunded' where tenant_id = $1 and id = $2", [ctx.tenantId, order.id]);
  await db.query(
    `insert into app.outbox_events (tenant_id, type, aggregate_id, payload, dedupe_key)
     values ($1, 'payment.refunded', $2, $3, $4)`,
    [ctx.tenantId, order.id,
      JSON.stringify({ orderId: order.id, branchId: order.branchId, orderNumber: order.orderNumber, paymentId: payment.id,
        amountMinor: Number(payment.amount), currency: payment.currency }),
      `payment.refunded:${payment.id}`]);
  order.paymentStatus = "refunded";
  return true;
}

/** Staff confirm the customer paid the full total in cash. Safe to repeat. */
export async function recordCashPayment(
  router: DeploymentRouter, ctx: TenantContext, orderId: string,
): Promise<{ paymentStatus: PaymentStatus; alreadyRecorded: boolean }> {
  requirePermission(ctx, "order.read");
  return tenantTransaction(router.poolFor(ctx), ctx, async (db) => {
    const order = await lockOrder(db, ctx, orderId);
    const recorded = await markCashPaid(db, ctx, order);
    return { paymentStatus: order.paymentStatus, alreadyRecorded: !recorded };
  });
}

/** A manager records that a cancelled order's cash was given back. Safe to repeat. */
export async function recordCashRefund(
  router: DeploymentRouter, ctx: TenantContext, orderId: string, reason: unknown,
): Promise<{ paymentStatus: PaymentStatus; alreadyRecorded: boolean }> {
  requirePermission(ctx, "order.read");
  const why = reasonText(reason);
  return tenantTransaction(router.poolFor(ctx), ctx, async (db) => {
    const order = await lockOrder(db, ctx, orderId);
    const recorded = await addCashRefund(db, ctx, order, why);
    return { paymentStatus: order.paymentStatus, alreadyRecorded: !recorded };
  });
}

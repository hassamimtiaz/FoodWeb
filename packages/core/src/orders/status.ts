// Order status rules (spec 11.3), exported as @repo/core/order-status. Pure and safe in the
// browser: the staff screen uses it to draw buttons, and the core service enforces the same
// table on the server, so a button that shouldn't be there can never succeed.
import type { Permission } from "../identity/permissions";

export type OrderStatus = "placed" | "accepted" | "preparing" | "ready" | "out_for_delivery" | "completed" | "rejected" | "cancelled";
export type OrderFulfillment = "pickup" | "delivery";

export const ORDER_STATUSES: readonly OrderStatus[] = [
  "placed", "accepted", "preparing", "ready", "out_for_delivery", "completed", "rejected", "cancelled",
];

export type OrderStep = {
  to: OrderStatus;
  permission: Permission;
  /** Only for this way of getting the order to the customer. */
  only?: OrderFulfillment;
  /** Rejecting and cancelling need a reason (spec 11.3). */
  needsReason?: boolean;
};

const cancel: OrderStep = { to: "cancelled", permission: "order.manage", needsReason: true };

// Front counter (order.accept) takes, rejects and hands over orders; the kitchen
// (order.prepare, order.ready) cooks; only managers (order.manage) cancel.
const STEPS: Record<OrderStatus, readonly OrderStep[]> = {
  placed: [
    { to: "accepted", permission: "order.accept" },
    { to: "rejected", permission: "order.accept", needsReason: true },
    cancel,
  ],
  accepted: [{ to: "preparing", permission: "order.prepare" }, cancel],
  preparing: [{ to: "ready", permission: "order.ready" }, cancel],
  ready: [
    { to: "completed", permission: "order.accept", only: "pickup" },
    { to: "out_for_delivery", permission: "order.accept", only: "delivery" },
    cancel,
  ],
  out_for_delivery: [{ to: "completed", permission: "order.accept" }],
  completed: [],
  rejected: [],
  cancelled: [],
};

export const FINISHED: ReadonlySet<OrderStatus> = new Set(["completed", "rejected", "cancelled"]);

/** Every step the order's current status allows for its fulfillment type, ignoring who asks. */
export function stepsFrom(status: OrderStatus, fulfillment: OrderFulfillment): OrderStep[] {
  return STEPS[status].filter((s) => !s.only || s.only === fulfillment);
}

/** The steps this person may take now. */
export function allowedSteps(status: OrderStatus, fulfillment: OrderFulfillment, permissions: ReadonlySet<Permission>): OrderStep[] {
  return stepsFrom(status, fulfillment).filter((s) => permissions.has(s.permission));
}

/** Plain words for staff screens. */
export const STATUS_LABEL: Record<OrderStatus, string> = {
  placed: "New",
  accepted: "Accepted",
  preparing: "Preparing",
  ready: "Ready",
  out_for_delivery: "Out for delivery",
  completed: "Completed",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

/** Button text for moving an order to each status. */
export const STEP_LABEL: Record<OrderStatus, string> = {
  placed: "Placed",
  accepted: "Accept",
  preparing: "Start preparing",
  ready: "Mark ready",
  out_for_delivery: "Send out for delivery",
  completed: "Complete",
  rejected: "Reject",
  cancelled: "Cancel order",
};

/** Staff queue tabs (spec FE-004). "Done" counts only today's, in the business's time zone. */
export type QueueTab = "new" | "active" | "ready" | "done";
export const QUEUE_TABS: readonly { key: QueueTab; label: string; statuses: readonly OrderStatus[] }[] = [
  { key: "new", label: "New", statuses: ["placed"] },
  { key: "active", label: "In progress", statuses: ["accepted", "preparing"] },
  { key: "ready", label: "Ready", statuses: ["ready", "out_for_delivery"] },
  { key: "done", label: "Done today", statuses: ["completed", "rejected", "cancelled"] },
];

/** Front-of-house roles see the customer's phone, email, address and totals; the kitchen doesn't. */
export const seesCustomerDetails = (permissions: ReadonlySet<Permission>) =>
  permissions.has("order.accept") || permissions.has("order.manage");

// Cash payments (spec 11.6; M4 PAY-001). The order's payment status is `unpaid` until staff
// confirm the cash arrived, `paid` after, and `refunded` once the cash was given back.
export type PaymentStatus = "unpaid" | "pending" | "paid" | "partially_refunded" | "refunded" | "failed";

/** Cash can be recorded once the restaurant has taken the order, not before or after it was turned down. */
export const CASH_RECORDABLE: ReadonlySet<OrderStatus> = new Set(["accepted", "preparing", "ready", "out_for_delivery", "completed"]);

export const canRecordCash = (status: OrderStatus, payment: PaymentStatus, permissions: ReadonlySet<Permission>) =>
  permissions.has("cash.record") && CASH_RECORDABLE.has(status) && payment !== "paid" && payment !== "refunded";

/** A cancelled order whose cash was kept: the customer is owed it back (spec 11.3). */
export const refundOwed = (status: OrderStatus, payment: PaymentStatus) => status === "cancelled" && payment === "paid";

/** Recording cash given back is for managers (order.manage), only when a refund is owed. */
export const canRecordRefund = (status: OrderStatus, payment: PaymentStatus, permissions: ReadonlySet<Permission>) =>
  permissions.has("order.manage") && refundOwed(status, payment);

export const PAYMENT_LABEL: Record<PaymentStatus, string> = {
  unpaid: "Cash, not paid yet",
  pending: "Payment pending",
  paid: "Paid in cash",
  partially_refunded: "Partly refunded",
  refunded: "Refunded in cash",
  failed: "Payment failed",
};

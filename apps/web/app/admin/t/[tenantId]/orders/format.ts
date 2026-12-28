import { refundOwed, type OrderFulfillment, type OrderStatus, type PaymentStatus } from "@repo/core/order-status";
import type { Tone } from "@/components/ui";

/** Badge colour per status. Badges always carry the status's name too, never colour alone. */
export const STATUS_TONE: Record<OrderStatus, Tone> = {
  placed: "warning",
  accepted: "accent",
  preparing: "accent",
  ready: "success",
  out_for_delivery: "success",
  completed: "neutral",
  rejected: "danger",
  cancelled: "danger",
};

export const FULFILLMENT_LABEL: Record<OrderFulfillment, string> = { pickup: "Pickup", delivery: "Delivery" };

/** "14:05" in the business's time zone. */
export const clock = (at: Date, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone }).format(at);

/** "Just now", "12 min ago", "2 h 5 min ago". */
export function ago(at: Date, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 ? `${hours} h ${minutes % 60} min ago` : `${hours} h ago`;
}

/** The payment as a badge on the order page. */
export function paymentBadge(status: OrderStatus, payment: PaymentStatus): { label: string; tone: Tone } {
  if (refundOwed(status, payment)) return { label: "Refund owed", tone: "danger" };
  if (payment === "paid") return { label: "Paid", tone: "success" };
  if (payment === "refunded") return { label: "Refunded", tone: "neutral" };
  return { label: "Not paid", tone: status === "rejected" || status === "cancelled" ? "neutral" : "warning" };
}

// Orders past the kitchen should have been paid for; the list flags them for the cash count.
const SHOULD_BE_PAID: ReadonlySet<OrderStatus> = new Set(["ready", "out_for_delivery", "completed"]);

/** A badge on the order list only where staff need to act: not paid yet, or cash owed back. */
export function listPaymentBadge(status: OrderStatus, payment: PaymentStatus | null): { label: string; tone: Tone } | null {
  if (!payment) return null;
  if (refundOwed(status, payment)) return { label: "Refund owed", tone: "danger" };
  if (payment === "unpaid" && SHOULD_BE_PAID.has(status)) return { label: "Not paid", tone: "warning" };
  return null;
}

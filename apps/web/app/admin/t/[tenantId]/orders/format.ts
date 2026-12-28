import type { OrderFulfillment, OrderStatus } from "@repo/core/order-status";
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

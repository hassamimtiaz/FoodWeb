// Order tracking for customers (spec 11.4 step 8, 12.2 GET /v1/orders/track, 13.3). The
// tracking code is the only key: its hash must match, it must not be expired or revoked, and
// the order must belong to the storefront's own business. The answer is deliberately small:
// no phone, email or address.
import { createHash } from "node:crypto";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import type { Site } from "../storefront/storefront";
import type { Fulfillment } from "./pricing";

export type OrderStatus = "placed" | "accepted" | "preparing" | "ready" | "out_for_delivery" | "completed" | "rejected" | "cancelled";

export type TrackedOrder = {
  orderNumber: number;
  status: OrderStatus;
  fulfillment: Fulfillment;
  placedAt: Date;
  branchName: string;
  currency: string;
  subtotalMinor: number;
  deliveryMinor: number;
  totalMinor: number;
  paymentStatus: string;
  items: { name: string; variantName: string | null; options: string[]; quantity: number; lineTotalMinor: number }[];
  timeline: { status: OrderStatus; at: Date }[];
};

// randomBytes(32) in base64url: 43 characters.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const notFound = () => new AppError("NOT_FOUND", "Order not found. Check the link you were given.");

export async function getOrderByTracking(router: DeploymentRouter, site: Site, token: unknown): Promise<TrackedOrder> {
  if (typeof token !== "string" || !TOKEN.test(token)) throw notFound();
  const hash = createHash("sha256").update(token).digest("hex");
  return tenantTransaction(router.poolFor(site), site, async (db) => {
    const { rows: [o] } = await db.query(
      `select o.id, o.order_number::float8 as order_number, o.status, o.fulfillment_type, o.created_at, o.currency,
              o.subtotal_minor::float8 as subtotal, o.delivery_minor::float8 as delivery, o.total_minor::float8 as total,
              o.payment_status, o.fulfillment_snapshot->>'branchName' as branch_name
         from app.order_tracking_tokens t join app.orders o on o.tenant_id = t.tenant_id and o.id = t.order_id
        where t.tenant_id = $1 and t.token_hash = $2 and t.revoked_at is null and t.expires_at > now()`,
      [site.tenantId, hash]);
    if (!o) throw notFound();
    const items = (await db.query(
      `select i.name_snapshot, i.variant_snapshot, i.quantity, i.line_total_minor::float8 as line_total,
              coalesce(array_agg(m.name_snapshot order by m.name_snapshot) filter (where m.id is not null), '{}') as options
         from app.order_items i
         left join app.order_item_modifiers m on m.tenant_id = i.tenant_id and m.order_item_id = i.id
        where i.tenant_id = $1 and i.order_id = $2
        group by i.tenant_id, i.id order by i.sort_order`,
      [site.tenantId, o.id])).rows;
    const timeline = (await db.query(
      `select to_status, occurred_at from app.order_status_history
        where tenant_id = $1 and order_id = $2 order by occurred_at, id`,
      [site.tenantId, o.id])).rows;
    return {
      orderNumber: o.order_number,
      status: o.status,
      fulfillment: o.fulfillment_type,
      placedAt: o.created_at,
      branchName: o.branch_name ?? "",
      currency: o.currency,
      subtotalMinor: o.subtotal,
      deliveryMinor: o.delivery,
      totalMinor: o.total,
      paymentStatus: o.payment_status,
      items: items.map((i) => ({ name: i.name_snapshot, variantName: i.variant_snapshot, options: i.options, quantity: i.quantity, lineTotalMinor: i.line_total })),
      timeline: timeline.map((t) => ({ status: t.to_status, at: t.occurred_at })),
    };
  });
}

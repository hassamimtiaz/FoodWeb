// Printable customer receipt for restaurant staff (M4 PAY-001). Built only from the order's
// frozen copies, so it shows what the customer ordered and paid even if the menu changed since.
// Front-of-house staff only: the kitchen doesn't see totals or customer details.
import { UUID } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import { branchScope, orderNotFound } from "./payments";
import { seesCustomerDetails, type OrderFulfillment, type OrderStatus, type PaymentStatus } from "./status";

export type Receipt = {
  businessName: string;
  businessPhone: string | null;
  branchName: string;
  branchAddress: string | null;
  orderNumber: number;
  status: OrderStatus;
  fulfillment: OrderFulfillment;
  placedAt: Date;
  customerName: string;
  deliveryAddress: string | null;
  items: { name: string; variantName: string | null; quantity: number; unitPriceMinor: number; lineTotalMinor: number; options: string[] }[];
  subtotalMinor: number;
  deliveryMinor: number;
  totalMinor: number;
  currency: string;
  paymentStatus: PaymentStatus;
  paidAt: Date | null;
  refundedAt: Date | null;
  timezone: string;
};

export async function getReceipt(router: DeploymentRouter, ctx: TenantContext, orderId: string): Promise<Receipt> {
  requirePermission(ctx, "order.read");
  if (!seesCustomerDetails(ctx.permissions)) throw new AppError("FORBIDDEN", "You don't have permission to do that.");
  if (typeof orderId !== "string" || !UUID.test(orderId)) throw orderNotFound();

  return tenantTransaction(router.poolFor(ctx), ctx, async (db) => {
    const { rows: [o] } = await db.query(
      `select o.order_number::float8 as order_number, o.status, o.fulfillment_type, o.created_at, o.currency, o.payment_status,
              o.subtotal_minor::float8 as subtotal, o.delivery_minor::float8 as delivery, o.total_minor::float8 as total,
              o.customer_snapshot->>'name' as customer_name, o.fulfillment_snapshot->>'address' as address,
              coalesce(o.fulfillment_snapshot->>'branchName', b.name) as branch_name, b.address as branch_address,
              s.timezone, s.contact_phone, g.published_json->>'brandName' as brand_name,
              (select p.recorded_at from app.payments p where p.tenant_id = o.tenant_id and p.order_id = o.id order by p.created_at limit 1) as paid_at,
              (select r.recorded_at from app.refunds r where r.tenant_id = o.tenant_id and r.order_id = o.id order by r.recorded_at limit 1) as refunded_at
         from app.orders o
         join app.branches b on b.tenant_id = o.tenant_id and b.id = o.branch_id
         join app.business_settings s on s.tenant_id = o.tenant_id
         left join app.branding g on g.tenant_id = o.tenant_id
        where o.tenant_id = $1 and o.id = $2 and ($3::uuid[] is null or o.branch_id = any($3))`,
      [ctx.tenantId, orderId, branchScope(ctx)]);
    if (!o) throw orderNotFound();

    const items = (await db.query(
      `select i.name_snapshot, i.variant_snapshot, i.quantity, i.unit_price_minor::float8 as unit_price,
              i.line_total_minor::float8 as line_total,
              coalesce(array_agg(m.name_snapshot order by m.group_name_snapshot, m.name_snapshot) filter (where m.id is not null), '{}') as options
         from app.order_items i
         left join app.order_item_modifiers m on m.tenant_id = i.tenant_id and m.order_item_id = i.id
        where i.tenant_id = $1 and i.order_id = $2
        group by i.tenant_id, i.id order by i.sort_order`,
      [ctx.tenantId, orderId])).rows;

    return {
      businessName: o.brand_name || ctx.name,
      businessPhone: o.contact_phone,
      branchName: o.branch_name,
      branchAddress: o.branch_address,
      orderNumber: o.order_number,
      status: o.status,
      fulfillment: o.fulfillment_type,
      placedAt: o.created_at,
      customerName: o.customer_name ?? "",
      deliveryAddress: o.fulfillment_type === "delivery" ? o.address : null,
      items: items.map((i) => ({
        name: i.name_snapshot, variantName: i.variant_snapshot, quantity: i.quantity, unitPriceMinor: i.unit_price,
        lineTotalMinor: i.line_total, options: i.options,
      })),
      subtotalMinor: o.subtotal,
      deliveryMinor: o.delivery,
      totalMinor: o.total,
      currency: o.currency,
      paymentStatus: o.payment_status,
      paidAt: o.payment_status === "unpaid" ? null : o.paid_at,
      refundedAt: o.refunded_at,
      timezone: o.timezone,
    };
  });
}

import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getStaffOrder } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { PAYMENT_LABEL, STATUS_LABEL } from "@repo/core/order-status";
import { ArrowLeftIcon, Badge, buttonStyles, Card, CardHeader } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { AdminShell } from "../../../../_components/admin-shell";
import { AutoRefresh } from "../auto-refresh";
import { ago, clock, FULFILLMENT_LABEL, paymentBadge, STATUS_TONE } from "../format";
import { OrderActions } from "./order-actions";
import { PaymentButtons } from "./payment-panel";

export const metadata: Metadata = { title: "Order", robots: { index: false } };

export default async function OrderPage({ params }: PageProps<"/admin/t/[tenantId]/orders/[orderId]">) {
  const { tenantId, orderId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/orders/${orderId}`);
  if (!ctx.permissions.has("order.read")) forbidden();
  const order = await getStaffOrder(pools().router, pools().platform, ctx, orderId).catch(handleAppError);
  const tz = order.timezone;
  const money = (minor: number) => formatMoney(minor, order.currency);
  const dateTime = (at: Date) =>
    new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tz }).format(at);

  return (
    <AdminShell ctx={ctx} active="orders">
      <AutoRefresh seconds={10} />
      <Link href={`/t/${tenantId}/orders`} className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeftIcon /> Orders
      </Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-[1.75rem]">Order #{order.orderNumber}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-ink-muted">
            <Badge tone={STATUS_TONE[order.status]} dot>{STATUS_LABEL[order.status]}</Badge>
            <Badge>{FULFILLMENT_LABEL[order.fulfillment]}</Badge>
            <span>{order.branchName} · Placed {clock(order.placedAt, tz)} · {ago(order.placedAt, new Date())}</span>
          </p>
        </div>
      </div>

      <div className="mb-6">
        <OrderActions
          tenantId={tenantId}
          orderId={order.id}
          version={order.version}
          steps={order.steps.map((s) => ({ to: s.to, needsReason: Boolean(s.needsReason) }))}
          askCash={order.canRecordCash}
          paid={order.money?.paymentStatus === "paid"}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          <Card>
            <CardHeader title="Items" />
            <ul className="divide-y divide-line" aria-label="Items">
              {order.items.map((item, i) => (
                <li key={i} className="flex gap-3 px-5 py-3">
                  <span className="w-8 shrink-0 font-semibold tabular-nums text-ink">{item.quantity}×</span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink">
                      {item.name}{item.variantName && <span className="font-normal text-ink-muted"> · {item.variantName}</span>}
                    </span>
                    {item.options.length > 0 && (
                      <span className="block text-sm text-ink-muted">{item.options.map((o) => `${o.group}: ${o.name}`).join(", ")}</span>
                    )}
                  </span>
                  {item.lineTotalMinor !== null && <span className="shrink-0 text-sm tabular-nums text-ink">{money(item.lineTotalMinor)}</span>}
                </li>
              ))}
            </ul>
            {order.money && (
              <dl className="space-y-1 border-t border-line px-5 py-4 text-sm">
                <div className="flex justify-between text-ink-muted"><dt>Subtotal</dt><dd className="tabular-nums">{money(order.money.subtotalMinor)}</dd></div>
                {order.fulfillment === "delivery" && (
                  <div className="flex justify-between text-ink-muted"><dt>Delivery</dt><dd className="tabular-nums">{money(order.money.deliveryMinor)}</dd></div>
                )}
                <div className="flex justify-between font-semibold text-ink"><dt>Total</dt><dd className="tabular-nums">{money(order.money.totalMinor)}</dd></div>
              </dl>
            )}
          </Card>

          {order.note && (
            <Card>
              <CardHeader title="Customer's note" />
              <p className="whitespace-pre-wrap p-5 text-sm text-ink">{order.note}</p>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {order.money && (() => {
            const badge = paymentBadge(order.status, order.money.paymentStatus);
            return (
              <Card>
                <CardHeader title="Payment" actions={<Badge tone={badge.tone} dot>{badge.label}</Badge>} />
                <div className="space-y-4 p-5 text-sm">
                  <dl className="space-y-3">
                    <div><dt className="text-ink-faint">Total</dt><dd className="text-base font-semibold tabular-nums text-ink">{money(order.money.totalMinor)}</dd></div>
                    <div><dt className="text-ink-faint">Payment</dt><dd className="text-ink">{PAYMENT_LABEL[order.money.paymentStatus]}</dd></div>
                    {order.money.paid && (
                      <div><dt className="text-ink-faint">Cash received</dt><dd className="text-ink">{dateTime(order.money.paid.at)} · {order.money.paid.by}</dd></div>
                    )}
                    {order.money.refund && (
                      <div>
                        <dt className="text-ink-faint">Cash given back</dt>
                        <dd className="text-ink">{money(order.money.refund.amountMinor)} · {dateTime(order.money.refund.at)} · {order.money.refund.by}</dd>
                        <dd className="text-ink-muted">Reason: {order.money.refund.reason}</dd>
                      </div>
                    )}
                  </dl>
                  <PaymentButtons
                    tenantId={tenantId}
                    orderId={order.id}
                    canRecordCash={order.canRecordCash}
                    canRecordRefund={order.canRecordRefund}
                    totalLabel={money(order.money.totalMinor)}
                  />
                  <Link href={`/t/${tenantId}/orders/${order.id}/receipt`} className={buttonStyles({ variant: "ghost", block: true })}>
                    Print receipt
                  </Link>
                </div>
              </Card>
            );
          })()}

          <Card>
            <CardHeader title="Customer" />
            <dl className="space-y-3 p-5 text-sm">
              <div><dt className="text-ink-faint">Name</dt><dd className="font-medium text-ink">{order.customerName}</dd></div>
              {order.customer && (
                <>
                  <div>
                    <dt className="text-ink-faint">Phone</dt>
                    <dd><a href={`tel:${order.customer.phone.replace(/[^\d+]/g, "")}`} className="font-medium text-ink underline underline-offset-2">{order.customer.phone}</a></dd>
                  </div>
                  {order.customer.email && <div><dt className="text-ink-faint">Email</dt><dd className="break-all text-ink">{order.customer.email}</dd></div>}
                  {order.customer.address && <div><dt className="text-ink-faint">Delivery address</dt><dd className="whitespace-pre-wrap text-ink">{order.customer.address}</dd></div>}
                </>
              )}
            </dl>
          </Card>

          <Card>
            <CardHeader title="History" />
            <ol className="space-y-3 p-5 text-sm" aria-label="History">
              {order.timeline.map((t, i) => (
                <li key={i}>
                  <span className="font-medium text-ink">{STATUS_LABEL[t.to]}</span>
                  <span className="text-ink-muted"> · {dateTime(t.at)}</span>
                  <span className="block text-ink-muted">{t.by ?? "Customer"}</span>
                  {t.reason && <span className="block text-ink">Reason: {t.reason}</span>}
                </li>
              ))}
            </ol>
          </Card>
        </div>
      </div>
    </AdminShell>
  );
}

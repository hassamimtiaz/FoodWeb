import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getReceipt } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { buttonStyles } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { PrintButton } from "./print-button";

export const metadata: Metadata = { title: "Receipt", robots: { index: false } };

const PAYMENT: Record<string, string> = {
  unpaid: "Not paid yet · pay in cash",
  paid: "Paid in cash",
  refunded: "Paid in cash · refunded",
};

/**
 * A customer receipt to print, narrow enough for a receipt printer and fine on A4. Built from
 * the order's frozen copies. Front-of-house staff only; the core service checks.
 */
export default async function ReceiptPage({ params }: PageProps<"/admin/t/[tenantId]/orders/[orderId]/receipt">) {
  const { tenantId, orderId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/orders/${orderId}/receipt`);
  if (!ctx.permissions.has("order.read")) forbidden();
  const r = await getReceipt(pools().router, ctx, orderId).catch(handleAppError);
  const money = (minor: number) => formatMoney(minor, r.currency);
  const when = (at: Date) =>
    new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: r.timezone }).format(at);

  return (
    <main className="min-h-screen bg-canvas px-4 py-8 print:bg-surface print:p-0">
      <div className="mx-auto mb-6 flex max-w-sm justify-between gap-2 print:hidden">
        <Link href={`/t/${tenantId}/orders/${orderId}`} className={buttonStyles({ variant: "ghost" })}>Back to order</Link>
        <PrintButton />
      </div>

      <article
        aria-label={`Receipt for order #${r.orderNumber}`}
        className="mx-auto max-w-sm rounded-card border border-line bg-surface p-6 font-mono text-sm text-ink shadow-card print:max-w-[80mm] print:rounded-none print:border-0 print:p-0 print:shadow-none"
      >
        <header className="space-y-0.5 border-b border-dashed border-line-strong pb-4 text-center">
          <h1 className="text-base font-bold">{r.businessName}</h1>
          <p>{r.branchName}</p>
          {r.branchAddress && <p className="whitespace-pre-wrap">{r.branchAddress}</p>}
          {r.businessPhone && <p>Tel {r.businessPhone}</p>}
        </header>

        <section className="space-y-0.5 border-b border-dashed border-line-strong py-4">
          <p className="text-base font-bold">Order #{r.orderNumber}</p>
          <p>{when(r.placedAt)}</p>
          <p>{r.fulfillment === "delivery" ? "Delivery" : "Pickup"} · {r.customerName}</p>
          {r.deliveryAddress && <p className="whitespace-pre-wrap">{r.deliveryAddress}</p>}
          {(r.status === "rejected" || r.status === "cancelled") && (
            <p className="font-bold">{r.status === "rejected" ? "REJECTED" : "CANCELLED"}</p>
          )}
        </section>

        <ul className="space-y-2 border-b border-dashed border-line-strong py-4" aria-label="Items">
          {r.items.map((item, i) => (
            <li key={i}>
              <div className="flex justify-between gap-3">
                <span>{item.quantity} × {item.name}{item.variantName ? ` (${item.variantName})` : ""}</span>
                <span className="shrink-0 tabular-nums">{money(item.lineTotalMinor)}</span>
              </div>
              {item.options.length > 0 && <p className="pl-4">+ {item.options.join(", ")}</p>}
              {item.quantity > 1 && <p className="pl-4">{money(item.unitPriceMinor)} each</p>}
            </li>
          ))}
        </ul>

        <dl className="space-y-0.5 border-b border-dashed border-line-strong py-4">
          <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{money(r.subtotalMinor)}</dd></div>
          {r.fulfillment === "delivery" && (
            <div className="flex justify-between"><dt>Delivery</dt><dd className="tabular-nums">{money(r.deliveryMinor)}</dd></div>
          )}
          <div className="flex justify-between text-base font-bold"><dt>Total</dt><dd className="tabular-nums">{money(r.totalMinor)}</dd></div>
          <p className="pt-1">No tax included.</p>
        </dl>

        <footer className="space-y-0.5 pt-4 text-center">
          <p className="font-bold">{PAYMENT[r.paymentStatus] ?? r.paymentStatus}</p>
          {r.paidAt && <p>Paid {when(r.paidAt)}</p>}
          {r.refundedAt && <p>Refunded {when(r.refundedAt)}</p>}
          <p className="pt-2">Thank you!</p>
        </footer>
      </article>
    </main>
  );
}

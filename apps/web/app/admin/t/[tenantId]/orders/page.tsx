import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { listOrders } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { QUEUE_TABS, STATUS_LABEL, type QueueTab } from "@repo/core/order-status";
import { Badge, Card, ChevronRightIcon, EmptyState, InboxIcon, PageHeader, cn } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { AdminShell } from "../../../_components/admin-shell";
import { AutoRefresh } from "./auto-refresh";
import { ago, clock, FULFILLMENT_LABEL, listPaymentBadge, STATUS_TONE } from "./format";
import { QueueWatcher } from "./queue-watcher";

export const metadata: Metadata = { title: "Orders", robots: { index: false } };

const EMPTY: Record<QueueTab, string> = {
  new: "New orders appear here as customers place them. This page checks every 10 seconds.",
  active: "Orders you've accepted appear here while they're being made.",
  ready: "Orders ready for pickup or out for delivery appear here.",
  done: "Orders completed, rejected or cancelled today appear here.",
};

export default async function OrdersPage({ params, searchParams }: PageProps<"/admin/t/[tenantId]/orders">) {
  const { tenantId } = await params;
  const { tab: tabParam, branch: branchParam } = await searchParams;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/orders`);
  if (!ctx.permissions.has("order.read")) forbidden();
  const queue = await listOrders(pools().router, ctx, {
    tab: typeof tabParam === "string" ? tabParam : undefined,
    branchId: typeof branchParam === "string" ? branchParam : null,
  }).catch(handleAppError);
  const now = new Date();

  const href = (tab: QueueTab, branch: string | null = queue.branchId) => {
    const query = new URLSearchParams();
    if (tab !== "new") query.set("tab", tab);
    if (branch) query.set("branch", branch);
    const qs = query.toString();
    return `/t/${tenantId}/orders${qs ? `?${qs}` : ""}`;
  };
  const tabLink = (current: boolean) => cn(
    "inline-flex shrink-0 items-center gap-1.5 rounded-control px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
    current ? "bg-accent-soft text-accent-soft-fg" : "text-ink-muted hover:bg-hover hover:text-ink",
  );
  const tabLabel = QUEUE_TABS.find((t) => t.key === queue.tab)!.label;

  return (
    <AdminShell ctx={ctx} active="orders">
      <AutoRefresh seconds={10} />
      <PageHeader
        title="Orders"
        description={`Times are in ${queue.timezone}. The list updates every 10 seconds.`}
        actions={<QueueWatcher newCount={queue.counts.new} newIds={queue.tab === "new" ? queue.orders.map((o) => o.id) : null} />}
      />

      {queue.branches.length > 1 && (
        <nav aria-label="Branch" className="mb-3 flex gap-1 overflow-x-auto">
          <Link href={href(queue.tab, null)} aria-current={!queue.branchId ? "page" : undefined} className={tabLink(!queue.branchId)}>
            All branches
          </Link>
          {queue.branches.map((b) => (
            <Link key={b.id} href={href(queue.tab, b.id)} aria-current={queue.branchId === b.id ? "page" : undefined} className={tabLink(queue.branchId === b.id)}>
              {b.name}
            </Link>
          ))}
        </nav>
      )}

      <nav aria-label="Order status" className="mb-4 flex gap-1 overflow-x-auto border-b border-line pb-3">
        {QUEUE_TABS.map((t) => {
          const current = t.key === queue.tab;
          return (
            <Link key={t.key} href={href(t.key)} aria-current={current ? "page" : undefined} className={tabLink(current)}>
              {t.label}
              <span className={cn("tabular-nums text-xs", current ? "text-accent-soft-fg" : "text-ink-faint")}>{queue.counts[t.key]}</span>
            </Link>
          );
        })}
      </nav>

      {queue.orders.length === 0 ? (
        <Card><EmptyState icon={InboxIcon} title={`No orders in ${tabLabel}`}>{EMPTY[queue.tab]}</EmptyState></Card>
      ) : (
        <ul className="space-y-2" aria-label={`${tabLabel} orders`}>
          {queue.orders.map((o) => {
            const payment = listPaymentBadge(o.status, o.paymentStatus);
            return (
              <li key={o.id}>
                <Link
                  href={`/t/${tenantId}/orders/${o.id}`}
                  aria-label={`Order #${o.orderNumber}, ${STATUS_LABEL[o.status]}${payment ? `, ${payment.label}` : ""}, ${o.customerName}`}
                  className="flex items-center gap-4 rounded-card border border-line bg-surface p-4 shadow-card transition-colors hover:border-line-strong"
                >
                  <span className="w-14 shrink-0 text-lg font-semibold tabular-nums text-ink">#{o.orderNumber}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="truncate font-medium text-ink">{o.customerName}</span>
                      <Badge tone={STATUS_TONE[o.status]} dot>{STATUS_LABEL[o.status]}</Badge>
                      <Badge>{FULFILLMENT_LABEL[o.fulfillment]}</Badge>
                      {payment && <Badge tone={payment.tone}>{payment.label}</Badge>}
                    </span>
                    <span className="mt-1 block text-sm text-ink-muted">
                      {o.itemCount} {o.itemCount === 1 ? "item" : "items"}
                      {queue.branches.length > 1 && <> · {o.branchName}</>}
                      {" · "}
                      {queue.tab === "done" ? `${STATUS_LABEL[o.status]} at ${clock(o.updatedAt, queue.timezone)}` : (
                        <>Placed {clock(o.placedAt, queue.timezone)} · {ago(o.placedAt, now)}</>
                      )}
                    </span>
                  </span>
                  {o.totalMinor !== null && (
                    <span className="hidden shrink-0 text-sm font-medium tabular-nums text-ink sm:block">{formatMoney(o.totalMinor, o.currency)}</span>
                  )}
                  <ChevronRightIcon className="shrink-0 text-ink-faint" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </AdminShell>
  );
}

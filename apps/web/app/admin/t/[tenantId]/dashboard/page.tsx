import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getDashboard, isAppError, type Dashboard, type SalesReport } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { STATUS_LABEL } from "@repo/core/order-status";
import { Alert, Badge, Card, CardHeader, ChevronRightIcon, PageHeader, SelectField, Button, buttonStyles, cn, type Tone } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { storefrontUrl } from "@/lib/server/storefront-url";
import { AdminShell } from "../../../_components/admin-shell";
import { openLabel } from "../branches/status";
import { AutoRefresh } from "../orders/auto-refresh";
import { ago, clock, STATUS_TONE } from "../orders/format";

export const metadata: Metadata = { title: "Dashboard", robots: { index: false } };

/** A new order waiting longer than this is flagged. */
const SLOW_MINUTES = 5;

const param = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 40) : "");
const longDate = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const shortDay = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function DashboardPage({ params, searchParams }: PageProps<"/admin/t/[tenantId]/dashboard">) {
  const { tenantId } = await params;
  const query = await searchParams;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/dashboard`);
  if (!ctx.permissions.has("order.read")) forbidden();

  let branchError: string | null = null;
  const load = (branchId: string | null) => getDashboard(pools(), ctx, { branchId });
  let dash: Dashboard;
  try {
    dash = await load(param(query.branch) || null);
  } catch (e) {
    if (!isAppError(e) || e.code !== "NOT_FOUND") return handleAppError(e);
    branchError = e.message;
    dash = await load(null).catch(handleAppError);
  }

  const now = new Date();
  const base = `/t/${tenantId}`;
  const money = (minor: number) => formatMoney(minor, dash.currency);
  const branchQuery = dash.branchId ? `&branch=${dash.branchId}` : "";
  const ordersHref = (tab: string) => `${base}/orders?tab=${tab}${branchQuery}`;
  const waitingMinutes = dash.queue.oldestNewAt ? (now.getTime() - dash.queue.oldestNewAt.getTime()) / 60_000 : 0;
  const caughtUp =
    dash.queue.new + dash.queue.active + dash.queue.ready === 0 &&
    !dash.refundsOwed && !dash.unpaidToday?.count && !dash.failedEmails;
  const url = dash.storefrontHost && ctx.tenantStatus === "active" ? storefrontUrl(dash.storefrontHost) : null;

  return (
    <AdminShell ctx={ctx} active="dashboard">
      <AutoRefresh seconds={30} />
      <PageHeader
        title="Dashboard"
        description={`${longDate(dash.today)} · times in ${dash.timezone}`}
        actions={
          <div className="flex flex-wrap gap-2">
            {ctx.permissions.has("branding.manage") && (
              <Link href={`${base}/preview`} className={buttonStyles({ variant: "secondary" })}>Preview</Link>
            )}
            {url && <a href={url} target="_blank" rel="noopener" className={buttonStyles()}>Open storefront</a>}
          </div>
        }
      />

      {branchError && <Alert tone="warning" role="alert" className="mb-6">{branchError} Showing all your branches.</Alert>}

      {dash.branches.length > 1 && (
        <form method="get" aria-label="Dashboard filter" className="mb-6 flex flex-wrap items-end gap-3">
          <SelectField label="Branch" name="branch" defaultValue={dash.branchId ?? ""} className="w-56">
            <option value="">All branches</option>
            {dash.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </SelectField>
          <Button type="submit" variant="secondary">Show</Button>
        </form>
      )}

      <div className="space-y-6">
        <section aria-labelledby="taking-orders">
          <Card>
            <CardHeader title={<span id="taking-orders">Taking orders</span>} description="Opening hours, closures and the ordering pause, as customers see them." />
            <ul className="divide-y divide-line">
              {dash.status.map((b) => {
                const s = openLabel(b, dash.timezone, now);
                return (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                    <span className="font-medium text-ink">{b.name}</span>
                    <Badge tone={s.tone}>{s.label}</Badge>
                  </li>
                );
              })}
            </ul>
          </Card>
        </section>

        <section aria-labelledby="attention">
          <h2 id="attention" className="mb-3 text-base font-semibold text-ink">Needs attention</h2>
          {caughtUp && (
            <Alert tone="success" role="status" className="mb-4" title="All caught up">No orders are waiting right now.</Alert>
          )}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <Tile
              label="New orders waiting"
              value={String(dash.queue.new)}
              note={dash.queue.oldestNewAt ? `Oldest placed ${ago(dash.queue.oldestNewAt, now).toLowerCase()}` : "Nothing to accept."}
              tone={dash.queue.new === 0 ? undefined : waitingMinutes >= SLOW_MINUTES ? "danger" : "warning"}
              href={ordersHref("new")}
            />
            <Tile label="In progress" value={String(dash.queue.active)} note="Accepted or being prepared." href={ordersHref("active")} />
            <Tile label="Ready" value={String(dash.queue.ready)} note="Waiting for pickup, or out for delivery." href={ordersHref("ready")} />
            {dash.unpaidToday && (
              <Tile
                label="Completed but not paid today"
                value={String(dash.unpaidToday.count)}
                note={dash.unpaidToday.count ? `${money(dash.unpaidToday.totalMinor)} with no cash recorded.` : "Every completed order is paid."}
                tone={dash.unpaidToday.count ? "warning" : undefined}
                href={ordersHref("done")}
              />
            )}
            {dash.refundsOwed !== null && (
              <Tile
                label="Refunds owed"
                value={String(dash.refundsOwed)}
                note={dash.refundsOwed ? "Cancelled after paying; record the cash given back on the order." : "No cash owed back."}
                tone={dash.refundsOwed ? "danger" : undefined}
              />
            )}
            {dash.failedEmails !== null && (
              <Tile
                label="Emails that failed"
                value={String(dash.failedEmails)}
                note={dash.failedEmails ? "In the last 7 days. Retry them from Notifications." : "Every email in the last 7 days was sent."}
                tone={dash.failedEmails ? "danger" : undefined}
                href={`${base}/settings/notifications`}
              />
            )}
          </div>
        </section>

        {dash.sales && <Sales sales={dash.sales} money={money} reportHref={`${base}/reports?from=${dash.today}&to=${dash.today}${branchQuery}`} />}

        <section aria-labelledby="latest">
          <Card>
            <CardHeader
              title={<span id="latest">Latest orders</span>}
              actions={<Link href={ordersHref("new")} className="text-sm font-medium text-accent hover:underline">All orders</Link>}
            />
            {dash.latest.length === 0 ? (
              <p className="p-5 text-sm text-ink-muted">
                No orders yet.{url ? " Share your storefront link to get your first one." : ""}
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {dash.latest.map((o) => (
                  <li key={o.id}>
                    <Link href={`${base}/orders/${o.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-hover">
                      <span className="w-14 shrink-0 font-semibold tabular-nums text-ink">#{o.orderNumber}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink">{o.customerName}</span>
                        <span className="block text-xs text-ink-muted">
                          {clock(o.placedAt, dash.timezone)} · {plural(o.itemCount, "item")}{dash.branches.length > 1 ? ` · ${o.branchName}` : ""}
                        </span>
                      </span>
                      {o.totalMinor !== null && <span className="hidden text-sm tabular-nums text-ink sm:inline">{money(o.totalMinor)}</span>}
                      <Badge tone={STATUS_TONE[o.status]}>{STATUS_LABEL[o.status]}</Badge>
                      <ChevronRightIcon className="size-4 shrink-0 text-ink-faint" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>
      </div>
    </AdminShell>
  );
}

function Tile({ label, value, note, tone, href }: { label: string; value: string; note: string; tone?: Tone; href?: string }) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-2 text-sm text-ink-muted">
        {label}
        {href && <ChevronRightIcon className="size-4 text-ink-faint" />}
      </span>
      <span className={cn("mt-1.5 block text-3xl font-semibold tracking-tight tabular-nums",
        tone === "danger" ? "text-danger" : tone === "warning" ? "text-warning" : "text-ink")}>{value}</span>
      <span className="mt-1 block text-xs text-ink-faint">{note}</span>
    </>
  );
  const frame = "block rounded-card border border-line bg-surface px-5 py-4 shadow-card";
  return href
    ? <Link href={href} aria-label={`${label}: ${value}. ${note}`} className={cn(frame, "transition-colors hover:border-line-strong hover:bg-hover")}>{body}</Link>
    : <div className={frame}>{body}</div>;
}

/** "▲ 12% vs yesterday", "Same as yesterday", or the yesterday figure when there's nothing to compare. */
function versus(today: number, yesterday: number, show: (v: number) => string): string {
  if (yesterday === 0) return today === 0 ? "None yesterday either." : "None yesterday.";
  const change = Math.round(((today - yesterday) / yesterday) * 100);
  if (change === 0) return `Same as yesterday (${show(yesterday)}).`;
  return `${change > 0 ? "▲" : "▼"} ${Math.abs(change)}% vs yesterday (${show(yesterday)}).`;
}

function Sales({ sales, money, reportHref }: {
  sales: { today: SalesReport; yesterday: SalesReport; week: SalesReport };
  money: (minor: number) => string;
  reportHref: string;
}) {
  const { today, yesterday, week } = sales;
  const count = (n: number) => String(n);
  const max = Math.max(...week.byDay.map((d) => d.salesMinor), 0);
  return (
    <>
      <section aria-labelledby="today-sales">
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <h2 id="today-sales" className="text-base font-semibold text-ink">Today so far</h2>
          <Link href={reportHref} className="text-sm font-medium text-accent hover:underline">Full report</Link>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Figure label="Orders placed" value={count(today.placed.count)} note={versus(today.placed.count, yesterday.placed.count, count)} />
          <Figure label="Completed sales" value={money(today.completed.totalMinor)}
            note={versus(today.completed.totalMinor, yesterday.completed.totalMinor, money)} />
          <Figure label="Cash collected" value={money(today.cash.amountMinor)} note={versus(today.cash.amountMinor, yesterday.cash.amountMinor, money)} />
          <Figure label="Average completed order" value={today.completed.averageMinor === null ? "—" : money(today.completed.averageMinor)}
            note={yesterday.completed.averageMinor === null ? "No completed orders yesterday." : `Yesterday: ${money(yesterday.completed.averageMinor)}.`} />
        </div>
        <p className="mt-2 text-xs text-ink-faint">Orders placed since midnight; sales count completed orders only.</p>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <CardHeader title="Last 7 days" description={`Completed sales per day · ${money(week.completed.totalMinor)} in total`} />
          <ol aria-label="Completed sales, last 7 days" className="flex h-52 items-end gap-2 p-5">
            {week.byDay.map((d) => {
              const height = max ? Math.max(4, Math.round((d.salesMinor / max) * 100)) : 4;
              const text = `${shortDay(d.date)}: ${money(d.salesMinor)}, ${plural(d.completed, "completed order")}`;
              return (
                <li key={d.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5" title={text}>
                  <span className="sr-only">{text}</span>
                  <span aria-hidden="true" className={cn("w-full max-w-12 rounded-t-control", d.salesMinor ? "bg-accent" : "bg-line")} style={{ height: `${height}%` }} />
                  <span aria-hidden="true" className="text-xs text-ink-muted">{shortDay(d.date)}</span>
                </li>
              );
            })}
          </ol>
        </Card>
        <Card>
          <CardHeader title="Top items" description="Last 7 days, from completed orders." />
          {week.popularItems.length === 0 ? (
            <p className="p-5 text-sm text-ink-muted">No completed orders in the last 7 days.</p>
          ) : (
            <ol aria-label="Top items" className="divide-y divide-line">
              {week.popularItems.slice(0, 5).map((i, n) => (
                <li key={`${i.name}-${i.variantName}`} className="flex items-center gap-3 px-5 py-2.5 text-sm">
                  <span className="w-4 shrink-0 text-ink-faint tabular-nums">{n + 1}</span>
                  <span className="min-w-0 flex-1 truncate font-medium text-ink">{i.name}{i.variantName ? ` (${i.variantName})` : ""}</span>
                  <span className="shrink-0 tabular-nums text-ink-muted">{i.quantity} sold</span>
                </li>
              ))}
            </ol>
          )}
        </Card>
      </div>
    </>
  );
}

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <Card className="px-5 py-4">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums text-ink">{value}</p>
      <p className="mt-1 text-xs text-ink-faint">{note}</p>
    </Card>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getBusinessSettings, getSalesReport, isAppError, MAX_REPORT_DAYS, type SalesReport } from "@repo/core";
import { addDays, localTime } from "@repo/core/hours";
import { formatMoney } from "@repo/core/money";
import { STATUS_LABEL } from "@repo/core/order-status";
import { Alert, Badge, Button, Card, CardHeader, DownloadIcon, Field, PageHeader, SelectField, buttonStyles, cn } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { AdminShell } from "../../../_components/admin-shell";
import { STATUS_TONE } from "../orders/format";

export const metadata: Metadata = { title: "Reports", robots: { index: false } };

type Range = { key: string; label: string; from: string; to: string };

const EXPORTS = [
  { kind: "orders", label: "Orders" },
  { kind: "daily", label: "Daily summary" },
  { kind: "items", label: "Items sold" },
] as const;

/** Quick choices, as local dates in the business's time zone. */
function ranges(today: string): Range[] {
  return [
    { key: "today", label: "Today", from: today, to: today },
    { key: "yesterday", label: "Yesterday", from: addDays(today, -1), to: addDays(today, -1) },
    { key: "7d", label: "Last 7 days", from: addDays(today, -6), to: today },
    { key: "month", label: "This month", from: `${today.slice(0, 8)}01`, to: today },
  ];
}

const param = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 40) : "");
const longDate = (date: string) =>
  new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
    .format(new Date(`${date}T00:00:00Z`));

export default async function ReportsPage({ params, searchParams }: PageProps<"/admin/t/[tenantId]/reports">) {
  const { tenantId } = await params;
  const query = await searchParams;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/reports`);
  if (!ctx.permissions.has("report.view")) forbidden();
  const { router } = pools();
  const settings = await getBusinessSettings(router, ctx).catch(handleAppError);
  const today = localTime(new Date(), settings.timezone).date;
  const quick = ranges(today);

  const from = param(query.from) || today;
  const to = param(query.to) || from;
  const branchId = param(query.branch) || null;
  let report: SalesReport | null = null;
  let error: { message: string; fields?: Readonly<Record<string, string>> } | null = null;
  try {
    report = await getSalesReport(router, ctx, { from, to, branchId });
  } catch (e) {
    if (!isAppError(e) || !["VALIDATION_FAILED", "NOT_FOUND"].includes(e.code)) return handleAppError(e);
    error = { message: e.message, fields: e.fields };
  }

  const href = (r: { from: string; to: string }) => {
    const q = new URLSearchParams({ from: r.from, to: r.to });
    if (branchId) q.set("branch", branchId);
    return `/t/${tenantId}/reports?${q}`;
  };
  const exportHref = (kind: string) => {
    const q = new URLSearchParams({ kind, from, to });
    if (branchId) q.set("branch", branchId);
    return `/t/${tenantId}/reports/export?${q}`;
  };
  const money = (minor: number) => formatMoney(minor, report?.currency ?? settings.currency);
  const period = from === to ? longDate(from) : `${longDate(from)} to ${longDate(to)}`;
  const branchName = report?.branches.find((b) => b.id === report?.branchId)?.name;

  return (
    <AdminShell ctx={ctx} active="reports">
      <PageHeader title="Reports" description={`Orders placed on the chosen days, midnight to midnight in ${settings.timezone}.`} />

      <nav aria-label="Quick dates" className="mb-4 flex gap-1 overflow-x-auto">
        {quick.map((r) => {
          const current = r.from === from && r.to === to;
          return (
            <Link key={r.key} href={href(r)} aria-current={current ? "page" : undefined}
              className={cn(
                "inline-flex shrink-0 items-center rounded-control px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
                current ? "bg-accent-soft text-accent-soft-fg" : "text-ink-muted hover:bg-hover hover:text-ink",
              )}>
              {r.label}
            </Link>
          );
        })}
      </nav>

      <Card className="mb-6">
        <form method="get" className="flex flex-wrap items-end gap-4 p-5" aria-label="Report filters">
          <Field label="From" name="from" type="date" defaultValue={from} max="9999-12-31" required className="w-44" error={error?.fields?.from} />
          <Field label="To" name="to" type="date" defaultValue={to} max="9999-12-31" required className="w-44" error={error?.fields?.to} />
          {(report?.branches.length ?? 0) > 1 && (
            <SelectField label="Branch" name="branch" defaultValue={branchId ?? ""} className="w-48">
              <option value="">All branches</option>
              {report!.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </SelectField>
          )}
          <Button type="submit" variant="secondary">Show report</Button>
          <p className="w-full text-xs text-ink-faint">Up to {MAX_REPORT_DAYS} days per report.</p>
        </form>
      </Card>

      {error && !error.fields && <Alert tone="danger" role="alert" className="mb-6">{error.message}</Alert>}

      {report && (
        <Card className="mb-6">
          <section aria-labelledby="downloads" className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="min-w-0">
              <h2 id="downloads" className="text-[0.9375rem] font-semibold text-ink">Download</h2>
              <p className="mt-0.5 text-sm text-ink-muted">
                CSV files for Excel or Google Sheets, for these days{branchName ? ` at ${branchName}` : ""}. No customer details are included.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {EXPORTS.map((x) => (
                <a key={x.kind} href={exportHref(x.kind)} download className={buttonStyles({ variant: "secondary" })}>
                  <DownloadIcon />
                  {x.label}
                </a>
              ))}
            </div>
          </section>
        </Card>
      )}

      {report && (
        <div className="space-y-6">
          <h2 className="text-base font-semibold text-ink">
            {period}{branchName ? ` · ${branchName}` : report.branches.length > 1 ? " · All branches" : ""}
          </h2>
          {report.placed.count === 0 && (
            <Alert tone="neutral" role="status">No orders were placed on these days.</Alert>
          )}
          {report.otherCurrencyCount > 0 && (
            <Alert tone="warning">
              {report.otherCurrencyCount} order{report.otherCurrencyCount === 1 ? " was" : "s were"} in another currency.
              They&apos;re counted but not added to the money totals.
            </Alert>
          )}

          <section aria-label="Summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Figure label="Orders placed" value={String(report.placed.count)} note={`${money(report.placed.totalMinor)} in total. Every status, including turned down and cancelled.`} />
            <Figure label="Completed sales" value={money(report.completed.totalMinor)}
              note={`${report.completed.count} completed order${report.completed.count === 1 ? "" : "s"}, including ${money(report.completed.deliveryMinor)} delivery fees.`} />
            <Figure label="Average completed order" value={report.completed.averageMinor === null ? "—" : money(report.completed.averageMinor)}
              note="Completed sales divided by completed orders." />
            <Figure label="Net cash" value={money(report.netCashMinor)} note="Cash collected minus cash given back." />
            <Figure label="Cash collected" value={money(report.cash.amountMinor)}
              note={`${report.cash.count} payment${report.cash.count === 1 ? "" : "s"} staff marked as received, for these orders.`} />
            <Figure label="Refunds" value={money(report.refunds.amountMinor)}
              note={`${report.refunds.count} cash refund${report.refunds.count === 1 ? "" : "s"} for these orders.`} />
            <Figure label="Completed but not paid" value={money(report.unpaidCompleted.totalMinor)} tone={report.unpaidCompleted.count ? "warning" : undefined}
              note={`${report.unpaidCompleted.count} completed order${report.unpaidCompleted.count === 1 ? "" : "s"} with no cash recorded.`} />
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="By status" description="Where the orders placed on these days are now." />
              <Table label="Orders by status" head={["Status", "Orders", "Value"]}
                rows={report.byStatus.map((s) => [
                  <Badge key="s" tone={STATUS_TONE[s.status]}>{STATUS_LABEL[s.status]}</Badge>, String(s.count), money(s.totalMinor),
                ])} />
            </Card>
            <Card>
              <CardHeader title="Popular items" description="From completed orders, as they were sold." />
              {report.popularItems.length === 0
                ? <p className="p-5 text-sm text-ink-muted">No completed orders on these days.</p>
                : <Table label="Popular items" head={["Item", "Sold", "Revenue"]}
                    rows={report.popularItems.map((i) => [`${i.name}${i.variantName ? ` (${i.variantName})` : ""}`, String(i.quantity), money(i.revenueMinor)])} />}
            </Card>
          </div>

          {report.byDay.length > 1 && (
            <Card>
              <CardHeader title="By day" />
              <Table label="Orders by day" head={["Day", "Placed", "Completed", "Sales", "Cash", "Refunds"]}
                rows={report.byDay.map((d) => [longDate(d.date), String(d.placed), String(d.completed), money(d.salesMinor), money(d.cashMinor), money(d.refundsMinor)])} />
            </Card>
          )}

          {report.byBranch && report.byBranch.length > 1 && (
            <Card>
              <CardHeader title="By branch" />
              <Table label="Orders by branch" head={["Branch", "Placed", "Completed", "Sales", "Cash", "Refunds"]}
                rows={report.byBranch.map((b) => [b.name, String(b.placed), String(b.completed), money(b.salesMinor), money(b.cashMinor), money(b.refundsMinor)])} />
            </Card>
          )}
        </div>
      )}
    </AdminShell>
  );
}

function Figure({ label, value, note, tone }: { label: string; value: string; note: string; tone?: "warning" }) {
  return (
    <Card className="px-5 py-4">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className={cn("mt-1.5 text-2xl font-semibold tracking-tight tabular-nums", tone === "warning" ? "text-warning" : "text-ink")}>{value}</p>
      <p className="mt-1 text-xs text-ink-faint">{note}</p>
    </Card>
  );
}

/** A simple table; the first column is the row header and numbers are right-aligned. */
function Table({ label, head, rows }: { label: string; head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" aria-label={label}>
        <thead>
          <tr className="border-b border-line text-left text-xs text-ink-muted">
            {head.map((h, i) => <th key={h} scope="col" className={cn("px-5 py-2.5 font-medium whitespace-nowrap", i > 0 && "text-right")}>{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((cells, r) => (
            <tr key={r}>
              {cells.map((c, i) => i === 0
                ? <th key={i} scope="row" className="px-5 py-2.5 text-left font-medium whitespace-nowrap text-ink">{c}</th>
                : <td key={i} className="px-5 py-2.5 text-right whitespace-nowrap tabular-nums text-ink">{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// CSV exports from the Reports page (spec 11.7; REP-002 exports). Same access, dates and branch
// scope as the sales report (checkReportInput), from the orders' saved amounts and frozen item
// copies. No customer details (name, phone, email, address) in any file: an export must never
// become a customer list (spec 11.7, 15). Read-only.
import type { Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import type { TenantContext } from "../identity/access";
import { addDays, zonedTime } from "../branches/schedule";
import { STATUS_LABEL, PAYMENT_LABEL, type OrderStatus, type PaymentStatus } from "../orders/status";
import { csvMoney, toCsv, type CsvValue } from "./csv";
import { branchNotFound, checkReportInput, getSalesReport, type SalesReportInput } from "./sales";

export type ExportKind = "orders" | "daily" | "items";
export const EXPORT_KINDS: readonly ExportKind[] = ["orders", "daily", "items"];

export type ExportFile = {
  filename: string;
  /** The whole file, ready to send as text/csv. */
  csv: string;
  /** Data rows, not counting the header (or the total and note rows). */
  rows: number;
  /** True when the Orders file stopped at MAX_EXPORT_ROWS. */
  truncated: boolean;
};

/** The Orders file stops here, and says so in its last line. */
export const MAX_EXPORT_ROWS = 20_000;

const FULFILLMENT: Record<string, string> = { pickup: "Pickup", delivery: "Delivery" };
const n = (v: unknown) => Number(v ?? 0);

const filename = (ctx: TenantContext, kind: ExportKind, from: string, to: string) =>
  `${ctx.slug}-${kind === "daily" ? "daily-summary" : kind === "items" ? "items-sold" : "orders"}-${from === to ? from : `${from}-to-${to}`}.csv`;

/** Local date and time ("2026-12-01", "23:30") in the business's time zone. */
function local(at: Date, timeZone: string): [string, string] {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(at).map((p) => [p.type, p.value]),
  );
  return [`${parts.year}-${parts.month}-${parts.day}`, `${parts.hour}:${parts.minute}`];
}

type Scope = { tz: string; currency: string; start: Date; end: Date; branches: string[] | null; branchNames: Map<string, string> };

/** Settings, the range as instants and the branches in scope; checks the chosen branch exists. */
async function scope(db: Db, ctx: TenantContext, from: string, to: string, branchId: string | null): Promise<Scope> {
  const settings = (await db.query<{ timezone: string; currency: string }>(
    "select timezone, currency from app.business_settings where tenant_id = $1", [ctx.tenantId])).rows[0];
  if (!settings) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
  const branches = (await db.query<{ id: string; name: string }>(
    "select id, name from app.branches where tenant_id = $1 and ($2::uuid[] is null or id = any($2))",
    [ctx.tenantId, ctx.allowedBranchIds === "all" ? null : ctx.allowedBranchIds])).rows;
  if (branchId && !branches.some((b) => b.id === branchId)) throw branchNotFound();
  const tz = settings.timezone;
  return {
    tz,
    currency: settings.currency,
    start: zonedTime(from, "00:00", tz),
    end: zonedTime(addDays(to, 1), "00:00", tz),
    branches: branchId ? [branchId] : ctx.allowedBranchIds === "all" ? null : [...ctx.allowedBranchIds],
    branchNames: new Map(branches.map((b) => [b.id, b.name])),
  };
}

/** One row per order placed on the chosen days, oldest first. */
export async function exportOrders(router: DeploymentRouter, ctx: TenantContext, input: SalesReportInput): Promise<ExportFile> {
  const { from, to, branchId } = checkReportInput(ctx, input);
  return tenantTransaction(router.poolFor(ctx), ctx, async (db) => {
    const s = await scope(db, ctx, from, to, branchId);
    const { rows } = await db.query(
      `select o.id, o.created_at, o.order_number::float8 as order_number, o.branch_id, o.status, o.fulfillment_type,
              o.subtotal_minor::float8 as subtotal, o.delivery_minor::float8 as delivery, o.total_minor::float8 as total,
              o.currency, o.payment_status,
              (select coalesce(sum(i.quantity), 0)::int from app.order_items i where i.tenant_id = o.tenant_id and i.order_id = o.id) as items,
              (select max(p.recorded_at) from app.payments p where p.tenant_id = o.tenant_id and p.order_id = o.id and p.status = 'paid') as paid_at,
              (select sum(r.amount_minor)::float8 from app.refunds r where r.tenant_id = o.tenant_id and r.order_id = o.id) as refunded
         from app.orders o
        where o.tenant_id = $1 and o.created_at >= $2 and o.created_at < $3 and ($4::uuid[] is null or o.branch_id = any($4))
        order by o.created_at, o.order_number, o.id
        limit ${MAX_EXPORT_ROWS + 1}`,
      [ctx.tenantId, s.start, s.end, s.branches]);
    const truncated = rows.length > MAX_EXPORT_ROWS;
    const kept = rows.slice(0, MAX_EXPORT_ROWS);

    const body: CsvValue[][] = kept.map((r) => {
      const [date, time] = local(r.created_at, s.tz);
      const paid = r.paid_at ? local(r.paid_at, s.tz).join(" ") : "";
      return [
        date, time, r.order_number, s.branchNames.get(r.branch_id) ?? "", STATUS_LABEL[r.status as OrderStatus] ?? r.status,
        FULFILLMENT[r.fulfillment_type] ?? r.fulfillment_type, r.items, csvMoney(n(r.subtotal)), csvMoney(n(r.delivery)), csvMoney(n(r.total)),
        r.currency, PAYMENT_LABEL[r.payment_status as PaymentStatus] ?? r.payment_status, paid, r.refunded === null ? "" : csvMoney(n(r.refunded)),
      ];
    });
    if (truncated) body.push([`Stopped at ${MAX_EXPORT_ROWS} orders. Choose fewer days to get the rest.`]);
    const header = [
      "Date", `Time (${s.tz})`, "Order", "Branch", "Status", "Method", "Items", "Subtotal", "Delivery fee", "Total", "Currency",
      "Payment", "Cash recorded", "Refunded",
    ];
    return { filename: filename(ctx, "orders", from, to), csv: toCsv(header, body), rows: kept.length, truncated };
  });
}

/** One row per local day with the report's figures, then a Total row. Built from the sales report. */
export async function exportDailySummary(router: DeploymentRouter, ctx: TenantContext, input: SalesReportInput): Promise<ExportFile> {
  const { from, to, branchId } = checkReportInput(ctx, input);
  const r = await getSalesReport(router, ctx, { from, to, branchId });
  const header = ["Date", "Orders placed", "Completed orders", `Completed sales (${r.currency})`, `Cash collected (${r.currency})`,
    `Refunds (${r.currency})`, `Net cash (${r.currency})`];
  const body: CsvValue[][] = r.byDay.map((d) => [
    d.date, d.placed, d.completed, csvMoney(d.salesMinor), csvMoney(d.cashMinor), csvMoney(d.refundsMinor), csvMoney(d.cashMinor - d.refundsMinor),
  ]);
  body.push(["Total", r.placed.count, r.completed.count, csvMoney(r.completed.totalMinor), csvMoney(r.cash.amountMinor),
    csvMoney(r.refunds.amountMinor), csvMoney(r.netCashMinor)]);
  if (r.otherCurrencyCount) body.push([`${r.otherCurrencyCount} order(s) in another currency are counted but not added to the money columns.`]);
  return { filename: filename(ctx, "daily", from, to), csv: toCsv(header, body), rows: r.byDay.length, truncated: false };
}

/** Every item and size sold in completed orders on the chosen days, most sold first. */
export async function exportItemsSold(router: DeploymentRouter, ctx: TenantContext, input: SalesReportInput): Promise<ExportFile> {
  const { from, to, branchId } = checkReportInput(ctx, input);
  return tenantTransaction(router.poolFor(ctx), ctx, async (db) => {
    const s = await scope(db, ctx, from, to, branchId);
    const { rows } = await db.query(
      `select i.name_snapshot as name, i.variant_snapshot as variant, sum(i.quantity)::float8 as quantity, sum(i.line_total_minor)::float8 as revenue
         from app.order_items i join app.orders o on o.tenant_id = i.tenant_id and o.id = i.order_id
        where o.tenant_id = $1 and o.created_at >= $2 and o.created_at < $3 and ($4::uuid[] is null or o.branch_id = any($4))
          and o.status = 'completed' and o.currency = $5
        group by 1, 2 order by 3 desc, 4 desc, 1, 2`,
      [ctx.tenantId, s.start, s.end, s.branches, s.currency]);
    const header = ["Item", "Size", "Quantity sold", `Revenue (${s.currency})`];
    const body: CsvValue[][] = rows.map((r) => [r.name, r.variant ?? "", n(r.quantity), csvMoney(n(r.revenue))]);
    return { filename: filename(ctx, "items", from, to), csv: toCsv(header, body), rows: rows.length, truncated: false };
  });
}

/** The export for a kind from the download link. */
export function exportReport(router: DeploymentRouter, ctx: TenantContext, kind: string, input: SalesReportInput): Promise<ExportFile> {
  if (kind === "orders") return exportOrders(router, ctx, input);
  if (kind === "daily") return exportDailySummary(router, ctx, input);
  if (kind === "items") return exportItemsSold(router, ctx, input);
  return Promise.reject(new AppError("NOT_FOUND", "That download doesn't exist."));
}

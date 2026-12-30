// Basic sales report (spec 11.6, 11.7; M4 REP-001). Read-only, from the orders' own saved
// amounts and frozen item copies, so later menu or price changes never change past figures.
//
// Every figure covers orders PLACED on the chosen local days (midnight to midnight in the
// business's time zone). Cash collected and refunds are those of these orders, whenever they
// were recorded. Gross placed orders, completed sales, collected cash and refunds are kept
// apart, and money is summed only in the business's currency.
import { UUID } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import { addDays, zonedTime } from "../branches/schedule";
import { ORDER_STATUSES, type OrderStatus } from "../orders/status";

export const MAX_REPORT_DAYS = 92;

export type SalesReportInput = { from: string; to: string; branchId?: string | null };
type Totals = { placed: number; completed: number; salesMinor: number; cashMinor: number; refundsMinor: number };
export type SalesReport = {
  from: string;
  to: string;
  timezone: string;
  currency: string;
  /** Branches this person may filter by. */
  branches: { id: string; name: string }[];
  branchId: string | null;
  placed: { count: number; totalMinor: number };
  completed: { count: number; totalMinor: number; deliveryMinor: number; averageMinor: number | null };
  cash: { count: number; amountMinor: number };
  refunds: { count: number; amountMinor: number };
  netCashMinor: number;
  /** Completed orders with no cash recorded. */
  unpaidCompleted: { count: number; totalMinor: number };
  byStatus: { status: OrderStatus; count: number; totalMinor: number }[];
  byDay: ({ date: string } & Totals)[];
  /** Per branch, only when no single branch is chosen. */
  byBranch: ({ branchId: string; name: string } & Totals)[] | null;
  popularItems: { name: string; variantName: string | null; quantity: number; revenueMinor: number }[];
  /** Orders in another currency (e.g. before a currency change): counted, not summed. */
  otherCurrencyCount: number;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = (v: unknown): v is string =>
  typeof v === "string" && DATE.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const invalid = (fields: Record<string, string>) => new AppError("VALIDATION_FAILED", "Check the dates.", fields);
const days = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
const n = (v: unknown) => Number(v ?? 0);

export const branchNotFound = () => new AppError("NOT_FOUND", "That branch isn't available. Choose another.");

/**
 * The checks every report and export makes first: `report.view`, valid local dates, at most
 * MAX_REPORT_DAYS days, and a branch this person may see (the branch's existence is checked
 * in the transaction).
 */
export function checkReportInput(ctx: TenantContext, input: SalesReportInput): { from: string; to: string; branchId: string | null } {
  requirePermission(ctx, "report.view");
  const { from, to } = input ?? ({} as SalesReportInput);
  if (!isDate(from)) throw invalid({ from: "Choose a start date." });
  if (!isDate(to)) throw invalid({ to: "Choose an end date." });
  if (to < from) throw invalid({ to: "The end date can't be before the start date." });
  if (days(from, to) > MAX_REPORT_DAYS) throw invalid({ to: `Choose at most ${MAX_REPORT_DAYS} days.` });
  const branchId = input.branchId ? String(input.branchId) : null;
  if (branchId && !UUID.test(branchId)) throw branchNotFound();
  if (branchId && ctx.allowedBranchIds !== "all" && !ctx.allowedBranchIds.includes(branchId)) throw branchNotFound();
  return { from, to, branchId };
}

export async function getSalesReport(router: DeploymentRouter, ctx: TenantContext, input: SalesReportInput): Promise<SalesReport> {
  const { from, to, branchId } = checkReportInput(ctx, input);

  return tenantTransaction(router.poolFor(ctx), ctx, async (db) => {
    const settings = (await db.query<{ timezone: string; currency: string }>(
      "select timezone, currency from app.business_settings where tenant_id = $1", [ctx.tenantId])).rows[0];
    if (!settings) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
    const branches = (await db.query<{ id: string; name: string }>(
      `select id, name from app.branches where tenant_id = $1 and ($2::uuid[] is null or id = any($2)) order by name, id`,
      [ctx.tenantId, ctx.allowedBranchIds === "all" ? null : ctx.allowedBranchIds])).rows;
    if (branchId && !branches.some((b) => b.id === branchId)) throw branchNotFound();

    const tz = settings.timezone;
    const scope = branchId ? [branchId] : ctx.allowedBranchIds === "all" ? null : [...ctx.allowedBranchIds];
    // $1 tenant, $2 start, $3 end (exclusive), $4 branches or null, $5 currency, $6 time zone.
    const params = [ctx.tenantId, zonedTime(from, "00:00", tz), zonedTime(addDays(to, 1), "00:00", tz), scope, settings.currency, tz];
    const ORDERS = `with o as (
      select * from app.orders
       where tenant_id = $1 and created_at >= $2 and created_at < $3 and ($4::uuid[] is null or branch_id = any($4)))`;
    // Postgres wants exactly the parameters a statement uses: the item query has no time zone.
    const q = (sql: string, used = params.length) => db.query(`${ORDERS} ${sql}`, params.slice(0, used)).then((r) => r.rows);

    // Per status, day and branch; money only in the business's currency.
    const groups = await q(`
      select status, (created_at at time zone $6)::date::text as day, branch_id,
             count(*) as orders, count(*) filter (where currency <> $5) as other,
             coalesce(sum(total_minor) filter (where currency = $5), 0) as total,
             coalesce(sum(delivery_minor) filter (where currency = $5), 0) as delivery,
             count(*) filter (where payment_status not in ('paid', 'refunded', 'partially_refunded')) as unpaid,
             coalesce(sum(total_minor) filter (where currency = $5 and payment_status not in ('paid', 'refunded', 'partially_refunded')), 0) as unpaid_total
        from o group by 1, 2, 3`);
    const cash = await q(`
      select (o.created_at at time zone $6)::date::text as day, o.branch_id, count(*) as count, coalesce(sum(p.amount_minor), 0) as amount
        from app.payments p join o on o.tenant_id = p.tenant_id and o.id = p.order_id
       where p.status = 'paid' and p.currency = $5 group by 1, 2`);
    const refunds = await q(`
      select (o.created_at at time zone $6)::date::text as day, o.branch_id, count(*) as count, coalesce(sum(r.amount_minor), 0) as amount
        from app.refunds r join o on o.tenant_id = r.tenant_id and o.id = r.order_id
       where r.currency = $5 group by 1, 2`);
    const popular = await q(`
      select i.name_snapshot as name, i.variant_snapshot as variant, sum(i.quantity) as quantity, sum(i.line_total_minor) as revenue
        from app.order_items i join o on o.tenant_id = i.tenant_id and o.id = i.order_id
       where o.status = 'completed' and o.currency = $5
       group by 1, 2 order by 3 desc, 4 desc, 1, 2 limit 10`, 5);

    const empty = (): Totals => ({ placed: 0, completed: 0, salesMinor: 0, cashMinor: 0, refundsMinor: 0 });
    const dayRows = new Map<string, Totals>();
    for (let d = from; d <= to; d = addDays(d, 1)) dayRows.set(d, empty());
    const branchRows = new Map(branches.filter((b) => !scope || scope.includes(b.id)).map((b) => [b.id, empty()]));
    const both = (day: string, branch: string, add: (t: Totals) => void) => {
      const a = dayRows.get(day);
      const b = branchRows.get(branch);
      if (a) add(a);
      if (b) add(b);
    };

    const byStatus = new Map<OrderStatus, { count: number; totalMinor: number }>(ORDER_STATUSES.map((s) => [s, { count: 0, totalMinor: 0 }]));
    const report = {
      placed: { count: 0, totalMinor: 0 },
      completed: { count: 0, totalMinor: 0, deliveryMinor: 0 },
      unpaidCompleted: { count: 0, totalMinor: 0 },
      other: 0,
    };
    for (const g of groups) {
      const s = byStatus.get(g.status as OrderStatus);
      if (s) { s.count += n(g.orders); s.totalMinor += n(g.total); }
      report.placed.count += n(g.orders);
      report.placed.totalMinor += n(g.total);
      report.other += n(g.other);
      const done = g.status === "completed";
      if (done) {
        report.completed.count += n(g.orders);
        report.completed.totalMinor += n(g.total);
        report.completed.deliveryMinor += n(g.delivery);
        report.unpaidCompleted.count += n(g.unpaid);
        report.unpaidCompleted.totalMinor += n(g.unpaid_total);
      }
      both(g.day, g.branch_id, (t) => {
        t.placed += n(g.orders);
        if (done) { t.completed += n(g.orders); t.salesMinor += n(g.total); }
      });
    }
    const sum = (rows: Record<string, unknown>[], key: "cashMinor" | "refundsMinor") => {
      let count = 0;
      let amount = 0;
      for (const r of rows) {
        count += n(r.count);
        amount += n(r.amount);
        both(String(r.day), String(r.branch_id), (t) => { t[key] += n(r.amount); });
      }
      return { count, amountMinor: amount };
    };
    const cashTotal = sum(cash, "cashMinor");
    const refundTotal = sum(refunds, "refundsMinor");

    return {
      from, to, timezone: tz, currency: settings.currency, branches, branchId,
      placed: report.placed,
      completed: {
        ...report.completed,
        averageMinor: report.completed.count ? Math.round(report.completed.totalMinor / report.completed.count) : null,
      },
      cash: cashTotal,
      refunds: refundTotal,
      netCashMinor: cashTotal.amountMinor - refundTotal.amountMinor,
      unpaidCompleted: report.unpaidCompleted,
      byStatus: ORDER_STATUSES.map((status) => ({ status, ...byStatus.get(status)! })),
      byDay: [...dayRows].map(([date, t]) => ({ date, ...t })),
      byBranch: branchId ? null : [...branchRows].map(([id, t]) => ({ branchId: id, name: branches.find((b) => b.id === id)!.name, ...t })),
      popularItems: popular.map((p) => ({ name: p.name, variantName: p.variant, quantity: n(p.quantity), revenueMinor: n(p.revenue) })),
      otherCurrencyCount: report.other,
    };
  });
}

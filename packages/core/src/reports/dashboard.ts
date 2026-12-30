// Restaurant dashboard (spec 11.7, 13.4): is each branch taking orders, what needs attention,
// and today's sales against yesterday and the last 7 days. Needs `order.read`. Money appears
// only for people who see totals (front of house) and sales only with `report.view`, from the
// same sales report as the Reports page, so the two always agree. Read-only.
import { tenantTransaction } from "../db";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import { loadBranches } from "../branches/branches";
import { addDays, localTime, openState, zonedTime, type OpenState } from "../branches/schedule";
import { UUID } from "../catalog/common";
import { SUMMARY_COLUMNS, toSummary, type StaffOrderSummary, type SummaryRow } from "../orders/staff";
import { seesCustomerDetails } from "../orders/status";
import { getSalesReport, type SalesReport } from "./sales";
import { readStorefrontHost, type PublishDeps } from "../business/publish";

export type DashboardBranchStatus = {
  id: string;
  name: string;
  /** Open or closed by hours and closures; `paused` and `active` are separate switches. */
  state: OpenState;
  orderingPaused: boolean;
  active: boolean;
  hasHours: boolean;
};

export type Dashboard = {
  timezone: string;
  currency: string;
  /** The storefront's address (e.g. foodweb.localhost), if it has one. */
  storefrontHost: string | null;
  /** Today's date in the business's time zone (YYYY-MM-DD). */
  today: string;
  /** Branches this person may filter by. */
  branches: { id: string; name: string }[];
  branchId: string | null;
  status: DashboardBranchStatus[];
  queue: { new: number; active: number; ready: number; oldestNewAt: Date | null };
  /** Front of house only (null for the kitchen). Cancelled orders whose cash wasn't given back yet. */
  refundsOwed: number | null;
  /** Front of house only. Orders placed today and completed with no cash recorded. */
  unpaidToday: { count: number; totalMinor: number } | null;
  /** Only for people who manage notifications (branding.manage). Emails given up on in 7 days. */
  failedEmails: number | null;
  /** The 5 newest orders. */
  latest: StaffOrderSummary[];
  /** Only with report.view. */
  sales: { today: SalesReport; yesterday: SalesReport; week: SalesReport } | null;
};

const LATEST = 5;

export async function getDashboard(
  { router, platform }: PublishDeps, ctx: TenantContext, filter: { branchId?: string | null } = {}, now: Date = new Date(),
): Promise<Dashboard> {
  requirePermission(ctx, "order.read");
  const branchNotFound = () => new AppError("NOT_FOUND", "That branch isn't available. Choose another.");
  const requested = filter.branchId ? String(filter.branchId) : null;
  if (requested && !UUID.test(requested)) throw branchNotFound();
  const frontOfHouse = seesCustomerDetails(ctx.permissions);

  const base = await tenantTransaction(router.poolFor(ctx), ctx, async (db) => {
    const settings = (await db.query<{ timezone: string; currency: string }>(
      "select timezone, currency from app.business_settings where tenant_id = $1", [ctx.tenantId])).rows[0];
    if (!settings) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
    const all = await loadBranches(db, ctx, ctx.allowedBranchIds === "all" ? "all" : [...ctx.allowedBranchIds]);
    if (requested && !all.some((b) => b.id === requested)) throw branchNotFound();
    const shown = requested ? all.filter((b) => b.id === requested) : all;
    const ids = shown.map((b) => b.id);
    const tz = settings.timezone;
    const today = localTime(now, tz).date;
    const dayStart = zonedTime(today, "00:00", tz);

    const q = (await db.query<{ n_new: number; n_active: number; n_ready: number; oldest: Date | null; owed: number; unpaid: number; unpaid_total: number }>(
      `select count(*) filter (where status = 'placed')::int as n_new,
              count(*) filter (where status in ('accepted', 'preparing'))::int as n_active,
              count(*) filter (where status in ('ready', 'out_for_delivery'))::int as n_ready,
              min(created_at) filter (where status = 'placed') as oldest,
              count(*) filter (where status = 'cancelled' and payment_status = 'paid')::int as owed,
              count(*) filter (where status = 'completed' and created_at >= $3
                                 and payment_status not in ('paid', 'refunded', 'partially_refunded'))::int as unpaid,
              coalesce(sum(total_minor) filter (where status = 'completed' and created_at >= $3 and currency = $4
                                 and payment_status not in ('paid', 'refunded', 'partially_refunded')), 0)::float8 as unpaid_total
         from app.orders where tenant_id = $1 and branch_id = any($2)`,
      [ctx.tenantId, ids, dayStart, settings.currency])).rows[0]!;

    const latest = (await db.query<SummaryRow>(
      `select ${SUMMARY_COLUMNS}
         from app.orders o join app.branches b on b.tenant_id = o.tenant_id and b.id = o.branch_id
        where o.tenant_id = $1 and o.branch_id = any($2) order by o.created_at desc, o.id limit ${LATEST}`,
      [ctx.tenantId, ids])).rows.map((r) => toSummary(r, frontOfHouse));

    const failed = ctx.permissions.has("branding.manage")
      ? (await db.query<{ n: number }>(
        `select count(*)::int as n from app.notification_deliveries
          where tenant_id = $1 and state = 'failed' and updated_at > now() - interval '7 days'`, [ctx.tenantId])).rows[0]!.n
      : null;

    return {
      timezone: tz,
      currency: settings.currency,
      today,
      branches: all.map((b) => ({ id: b.id, name: b.name })),
      branchId: requested,
      status: shown.map((b) => ({
        id: b.id, name: b.name, orderingPaused: b.orderingPaused, active: b.active, hasHours: b.hours.length > 0, state: openState(b.hours, b.closures, now, tz),
      })),
      queue: { new: q.n_new, active: q.n_active, ready: q.n_ready, oldestNewAt: q.oldest },
      refundsOwed: frontOfHouse ? q.owed : null,
      unpaidToday: frontOfHouse ? { count: q.unpaid, totalMinor: q.unpaid_total } : null,
      failedEmails: failed,
      latest,
    };
  });

  let sales: Dashboard["sales"] = null;
  if (ctx.permissions.has("report.view")) {
    const yesterday = addDays(base.today, -1);
    const input = (from: string, to: string) => ({ from, to, branchId: requested });
    const [today, prev, week] = await Promise.all([
      getSalesReport(router, ctx, input(base.today, base.today)),
      getSalesReport(router, ctx, input(yesterday, yesterday)),
      getSalesReport(router, ctx, input(addDays(base.today, -6), base.today)),
    ]);
    sales = { today, yesterday: prev, week };
  }
  return { ...base, storefrontHost: await readStorefrontHost(platform, ctx.tenantId), sales };
}

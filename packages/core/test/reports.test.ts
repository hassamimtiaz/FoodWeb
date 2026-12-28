// Basic sales report (spec 11.6, 11.7; M4 REP-001) as the runtime roles. Exact figures use Test
// Diner's fixed history on 1 and 2 December 2026 (scripts/sql/test-fixtures.sql), which other
// tests never add to: they only place orders today. Edge cases use a fresh business each.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDeploymentRouter, getSalesReport, requireTenantAccess, resolvePrincipal, type AppError, type Permission,
  type SalesReport, type TenantContext,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 2 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 6 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 2 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const ISSUER = "http://127.0.0.1:54321/auth/v1";
const DEPLOYMENT = "00000000-0000-4000-c000-000000000001";
const router = createDeploymentRouter({ [DEPLOYMENT]: app });
const DINER = "00000000-0000-4000-a000-00000000000e";
const GRILL = "00000000-0000-4000-a000-00000000000a";
const MAIN = "00000000-0000-4000-e000-0000000000e1";
const UPTOWN = "00000000-0000-4000-e000-0000000000e2";
const PLATFORM_OWNER = "00000000-0000-4000-d000-000000000001";

let boss: TenantContext;
let manager: TenantContext;
let cashier: TenantContext;
let kitchen: TenantContext;
let grillOwner: TenantContext;
beforeAll(async () => {
  const sign = (n: string, email: string) =>
    resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
  boss = await requireTenantAccess(platform, await sign("13", "owner.diner@example.test"), DINER);
  cashier = await requireTenantAccess(platform, await sign("14", "cashier.diner@example.test"), DINER);
  kitchen = await requireTenantAccess(platform, await sign("15", "kitchen.diner@example.test"), DINER);
  manager = await requireTenantAccess(platform, await sign("16", "manager.diner@example.test"), DINER);
  grillOwner = await requireTenantAccess(platform, await sign("02", "owner.grill@example.test"), GRILL);
});

const DECEMBER = { from: "2026-12-01", to: "2026-12-02" };
const fails = async (p: Promise<unknown>) => (await p.then(() => { throw new Error("expected a refusal"); }, (e: AppError) => e));

describe("Test Diner, 1–2 December", () => {
  it("adds up placed orders, completed sales, cash and refunds separately", async () => {
    const r = await getSalesReport(router, boss, DECEMBER);
    expect(r).toMatchObject({
      from: "2026-12-01", to: "2026-12-02", timezone: "Asia/Karachi", currency: "PKR", branchId: null,
      placed: { count: 7, totalMinor: 430000 },
      completed: { count: 5, totalMinor: 350000, deliveryMinor: 30000, averageMinor: 70000 },
      cash: { count: 5, amountMinor: 315000 },
      refunds: { count: 1, amountMinor: 30000 },
      netCashMinor: 285000,
      unpaidCompleted: { count: 1, totalMinor: 65000 },
      otherCurrencyCount: 0,
    });
    expect(r.byStatus.filter((s) => s.count)).toEqual([
      { status: "completed", count: 5, totalMinor: 350000 },
      { status: "rejected", count: 1, totalMinor: 50000 },
      { status: "cancelled", count: 1, totalMinor: 30000 },
    ]);
    expect(r.byStatus).toHaveLength(8);
    expect(r.popularItems).toEqual([
      { name: "Diner Burger", variantName: null, quantity: 6, revenueMinor: 300000 },
      { name: "Diner Fries", variantName: "Small", quantity: 1, revenueMinor: 20000 },
    ]);
  });

  it("splits by local day, so 23:30 counts on the 1st and midnight on the 2nd", async () => {
    const r = await getSalesReport(router, boss, DECEMBER);
    expect(r.byDay).toEqual([
      { date: "2026-12-01", placed: 5, completed: 3, salesMinor: 185000, cashMinor: 150000, refundsMinor: 30000 },
      { date: "2026-12-02", placed: 2, completed: 2, salesMinor: 165000, cashMinor: 165000, refundsMinor: 0 },
    ]);
    const first = await getSalesReport(router, boss, { from: "2026-12-01", to: "2026-12-01" });
    expect(first.placed.count).toBe(5);
    expect(first.byDay).toHaveLength(1);
  });

  it("splits by branch, and filters to one branch", async () => {
    const r = await getSalesReport(router, boss, DECEMBER);
    expect(r.branches.map((b) => b.name)).toEqual(["Main", "Uptown"]);
    expect(r.byBranch).toEqual([
      { branchId: MAIN, name: "Main", placed: 4, completed: 4, salesMinor: 235000, cashMinor: 170000, refundsMinor: 0 },
      { branchId: UPTOWN, name: "Uptown", placed: 3, completed: 1, salesMinor: 115000, cashMinor: 145000, refundsMinor: 30000 },
    ]);
    const uptown = await getSalesReport(router, boss, { ...DECEMBER, branchId: UPTOWN });
    expect(uptown).toMatchObject({
      branchId: UPTOWN, byBranch: null,
      placed: { count: 3, totalMinor: 195000 }, completed: { count: 1, totalMinor: 115000 },
      cash: { count: 2, amountMinor: 145000 }, refunds: { count: 1, amountMinor: 30000 },
    });
  });

  it("matches the orders and payments in the database", async () => {
    const r = await getSalesReport(router, boss, DECEMBER);
    const range = ["2026-11-30 19:00Z", "2026-12-02 19:00Z"];
    const { rows: [o] } = await owner.query(
      `select count(*)::int as placed, sum(total_minor)::int as total,
              count(*) filter (where status = 'completed')::int as completed,
              sum(total_minor) filter (where status = 'completed')::int as sales
         from app.orders where tenant_id = $1 and created_at >= $2 and created_at < $3`, [DINER, ...range]);
    const { rows: [p] } = await owner.query(
      `select count(*)::int as n, sum(p.amount_minor)::int as amount from app.payments p join app.orders o on o.id = p.order_id
        where o.tenant_id = $1 and o.created_at >= $2 and o.created_at < $3 and p.status = 'paid'`, [DINER, ...range]);
    const { rows: [f] } = await owner.query(
      `select count(*)::int as n, sum(f.amount_minor)::int as amount from app.refunds f join app.orders o on o.id = f.order_id
        where o.tenant_id = $1 and o.created_at >= $2 and o.created_at < $3`, [DINER, ...range]);
    expect([r.placed.count, r.placed.totalMinor, r.completed.count, r.completed.totalMinor]).toEqual([o.placed, o.total, o.completed, o.sales]);
    expect([r.cash.count, r.cash.amountMinor, r.refunds.count, r.refunds.amountMinor]).toEqual([p.n, p.amount, f.n, f.amount]);
    const days = r.byDay.reduce((t, d) => t + d.salesMinor, 0);
    const branches = r.byBranch!.reduce((t, b) => t + b.salesMinor, 0);
    expect([days, branches]).toEqual([r.completed.totalMinor, r.completed.totalMinor]);
  });
});

describe("who sees what", () => {
  it("shows a branch manager only their branches", async () => {
    const r = await getSalesReport(router, manager, DECEMBER);
    expect(r.branches.map((b) => b.name)).toEqual(["Uptown"]);
    expect(r.placed.count).toBe(3);
    expect(r.byBranch!.map((b) => b.name)).toEqual(["Uptown"]);
    expect((await fails(getSalesReport(router, manager, { ...DECEMBER, branchId: MAIN }))).code).toBe("NOT_FOUND");
  });

  it("refuses cashiers and kitchen staff, and another business's branch", async () => {
    for (const ctx of [cashier, kitchen]) expect((await fails(getSalesReport(router, ctx, DECEMBER))).code).toBe("FORBIDDEN");
    expect((await fails(getSalesReport(router, grillOwner, { ...DECEMBER, branchId: MAIN }))).code).toBe("NOT_FOUND");
    // Test Grill's own report never counts Test Diner's orders.
    expect((await getSalesReport(router, grillOwner, DECEMBER)).placed.count).toBe(0);
  });
});

describe("dates", () => {
  it("checks the range", async () => {
    const refused = async (input: { from: string; to: string }, fields: Record<string, string>) =>
      expect((await fails(getSalesReport(router, boss, input))).fields).toEqual(fields);
    await refused({ from: "", to: "2026-12-01" }, { from: "Choose a start date." });
    await refused({ from: "2026-12-01", to: "2026-02-30" }, { to: "Choose an end date." });
    await refused({ from: "2026-12-02", to: "2026-12-01" }, { to: "The end date can't be before the start date." });
    await refused({ from: "2026-01-01", to: "2026-04-03" }, { to: "Choose at most 92 days." });
    expect((await getSalesReport(router, boss, { from: "2026-01-01", to: "2026-04-02" })).byDay).toHaveLength(92);
    expect((await fails(getSalesReport(router, boss, { ...DECEMBER, branchId: "nope" }))).code).toBe("NOT_FOUND");
  });

  it("reports an empty range with zeros and no average", async () => {
    const r = await getSalesReport(router, boss, { from: "2026-11-01", to: "2026-11-03" });
    expect(r).toMatchObject({ placed: { count: 0, totalMinor: 0 }, completed: { count: 0, averageMinor: null }, netCashMinor: 0, popularItems: [] });
    expect(r.byDay.map((d) => d.date)).toEqual(["2026-11-01", "2026-11-02", "2026-11-03"]);
  });
});

describe("a fresh business", () => {
  /** An active business (New York time, to check another zone) with one branch. */
  async function shop() {
    const slug = `report-${randomUUID().slice(0, 8)}`;
    const { rows: [t] } = await owner.query<{ id: string }>(
      `insert into platform.tenants (name, slug, deployment_id, status, created_by) values ('Report Test', $1, $2, 'active', $3) returning id`,
      [slug, DEPLOYMENT, PLATFORM_OWNER]);
    const id = t!.id;
    const branchId = randomUUID();
    await owner.query("insert into app.tenants (id) values ($1)", [id]);
    await owner.query("insert into app.business_settings (tenant_id, currency, timezone) values ($1, 'USD', 'America/New_York')", [id]);
    await owner.query("insert into app.branches (tenant_id, id, name, slug) values ($1, $2, 'Only', 'only')", [id, branchId]);
    const ctx: TenantContext = {
      tenantId: id, slug, name: "Report Test", tenantStatus: "active", deploymentId: DEPLOYMENT, routingRevision: 1,
      actorId: PLATFORM_OWNER, role: "owner", permissions: new Set<Permission>(["report.view"]), allowedBranchIds: "all",
    };
    let number = 0;
    const order = async (at: string, total: number, extra: { currency?: string; item?: string } = {}) => {
      const orderId = randomUUID();
      await owner.query(
        `insert into app.orders (tenant_id, id, branch_id, order_number, fulfillment_type, status, currency, subtotal_minor, total_minor, customer_snapshot, created_at)
         values ($1, $2, $3, $4, 'pickup', 'completed', $5, $6, $6, '{"name":"R","phone":"1"}', $7)`,
        [id, orderId, branchId, ++number, extra.currency ?? "USD", total, at]);
      await owner.query(
        `insert into app.order_items (tenant_id, order_id, name_snapshot, base_price_minor, unit_price_minor, quantity, line_total_minor)
         values ($1, $2, $3, $4, $4, 1, $4)`, [id, orderId, extra.item ?? "Bagel", total]);
    };
    return { ctx, order };
  }

  it("uses the business's own time zone, daylight saving included", async () => {
    const s = await shop();
    // New York is UTC-5 in winter, UTC-4 in summer.
    await s.order("2026-12-02 04:59Z", 100); // 1 Dec, 23:59
    await s.order("2026-12-02 05:00Z", 200); // 2 Dec, 00:00
    await s.order("2026-07-02 03:59Z", 300); // 1 Jul, 23:59
    await s.order("2026-07-02 04:00Z", 400); // 2 Jul, 00:00
    expect((await getSalesReport(router, s.ctx, { from: "2026-12-01", to: "2026-12-01" })).completed.totalMinor).toBe(100);
    expect((await getSalesReport(router, s.ctx, { from: "2026-12-02", to: "2026-12-02" })).completed.totalMinor).toBe(200);
    expect((await getSalesReport(router, s.ctx, { from: "2026-07-01", to: "2026-07-01" })).completed.totalMinor).toBe(300);
    expect((await getSalesReport(router, s.ctx, { from: "2026-07-02", to: "2026-07-02" })).completed.totalMinor).toBe(400);
  });

  it("sums only the business's currency, and names items as they were sold", async () => {
    const s = await shop();
    await s.order("2026-12-05 15:00Z", 500, { item: "Old name" });
    await s.order("2026-12-05 16:00Z", 900, { currency: "EUR" });
    const r: SalesReport = await getSalesReport(router, s.ctx, { from: "2026-12-05", to: "2026-12-05" });
    expect(r).toMatchObject({ currency: "USD", placed: { count: 2, totalMinor: 500 }, completed: { count: 2, totalMinor: 500 }, otherCurrencyCount: 1 });
    expect(r.popularItems).toEqual([{ name: "Old name", variantName: null, quantity: 1, revenueMinor: 500 }]);
  });
});

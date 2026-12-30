// CSV exports from the Reports page (spec 11.7) as the runtime roles. Figures use Test Diner's
// fixed history on 1 and 2 December 2026 (scripts/sql/test-fixtures.sql), the same orders the
// report tests use; the row cap uses a fresh business.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDeploymentRouter, exportDailySummary, exportItemsSold, exportOrders, exportReport, getSalesReport, MAX_EXPORT_ROWS,
  requireTenantAccess, resolvePrincipal, type AppError, type Permission, type TenantContext,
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
const PLATFORM_OWNER = "00000000-0000-4000-d000-000000000001";
const DECEMBER = { from: "2026-12-01", to: "2026-12-02" };
const fails = async (p: Promise<unknown>) => (await p.then(() => { throw new Error("expected a refusal"); }, (e: AppError) => e));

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

/** Parses a CSV file the way a spreadsheet would (quotes, doubled quotes, CRLF). */
function parse(csv: string): string[][] {
  expect(csv.startsWith("\uFEFF")).toBe(true);
  expect(csv.endsWith("\r\n")).toBe(true);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const text = csv.slice(1);
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; } else if (c === "\r" && text[i + 1] === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; i++; } else cell += c;
  }
  return rows;
}
const money = (minor: number) => (minor / 100).toFixed(2);

describe("orders file", () => {
  it("has one row per order placed, oldest first, in local time", async () => {
    const file = await exportOrders(router, boss, DECEMBER);
    expect(file).toMatchObject({ filename: "testdiner-orders-2026-12-01-to-2026-12-02.csv", rows: 7, truncated: false });
    const [header, ...rows] = parse(file.csv);
    expect(header).toEqual([
      "Date", "Time (Asia/Karachi)", "Order", "Branch", "Status", "Method", "Items", "Subtotal", "Delivery fee", "Total", "Currency",
      "Payment", "Cash recorded", "Refunded",
    ]);
    expect(rows).toHaveLength(7);
    // History One: placed 05:00Z = 10:00 in Karachi, paid in cash.
    expect(rows[0]).toEqual(["2026-12-01", "10:00", "9001", "Main", "Completed", "Pickup", "2", "1000.00", "0.00", "1000.00", "PKR", "Paid in cash", expect.stringMatching(/^2026-12-01 \d\d:\d\d$/), ""]);
    // The cancelled order shows the cash given back.
    expect(rows.find((r) => r[4] === "Cancelled")).toEqual(expect.arrayContaining(["Uptown", "300.00", "Refunded in cash"]));
    expect(rows.map((r) => `${r[0]} ${r[1]}`)).toEqual([...rows.map((r) => `${r[0]} ${r[1]}`)].sort());
  });

  it("matches the orders in the database", async () => {
    const rows = parse((await exportOrders(router, boss, DECEMBER)).csv).slice(1);
    const { rows: [o] } = await owner.query(
      `select count(*)::int as n, sum(total_minor)::int as total, sum(delivery_minor)::int as delivery from app.orders
        where tenant_id = $1 and created_at >= '2026-11-30 19:00Z' and created_at < '2026-12-02 19:00Z'`, [DINER]);
    const sum = (i: number) => rows.reduce((t, r) => t + Math.round(Number(r[i]) * 100), 0);
    expect([rows.length, sum(9), sum(8)]).toEqual([o.n, o.total, o.delivery]);
  });

  it("never includes customer details", async () => {
    const { csv } = await exportOrders(router, boss, DECEMBER);
    const { rows } = await owner.query(
      `select customer_snapshot->>'name' as name, customer_snapshot->>'phone' as phone, fulfillment_snapshot->>'address' as address
         from app.orders where tenant_id = $1 and created_at >= '2026-11-30 19:00Z' and created_at < '2026-12-02 19:00Z'`, [DINER]);
    for (const r of rows) {
      for (const value of [r.name, r.phone, r.address]) if (value) expect(csv).not.toContain(value);
    }
  });

  it("stops at the row cap and says so", async () => {
    const slug = `export-${randomUUID().slice(0, 8)}`;
    const { rows: [t] } = await owner.query<{ id: string }>(
      `insert into platform.tenants (name, slug, deployment_id, status, created_by) values ('Export Test', $1, $2, 'active', $3) returning id`,
      [slug, DEPLOYMENT, PLATFORM_OWNER]);
    const id = t!.id;
    const branch = randomUUID();
    await owner.query("insert into app.tenants (id) values ($1)", [id]);
    await owner.query("insert into app.business_settings (tenant_id, currency, timezone) values ($1, 'PKR', 'Asia/Karachi')", [id]);
    await owner.query("insert into app.branches (tenant_id, id, name, slug) values ($1, $2, 'Only', 'only')", [id, branch]);
    await owner.query(
      `insert into app.orders (tenant_id, branch_id, order_number, fulfillment_type, status, currency, subtotal_minor, total_minor, customer_snapshot, created_at)
       select $1, $2, g, 'pickup', 'completed', 'PKR', 100, 100, '{"name":"X","phone":"1"}', '2026-12-05 06:00Z'::timestamptz + g * interval '1 second'
         from generate_series(1, $3::int) g`, [id, branch, MAX_EXPORT_ROWS + 5]);
    const ctx: TenantContext = {
      tenantId: id, slug, name: "Export Test", tenantStatus: "active", deploymentId: DEPLOYMENT, routingRevision: 1,
      actorId: PLATFORM_OWNER, role: "owner", permissions: new Set<Permission>(["report.view"]), allowedBranchIds: "all",
    };
    const file = await exportOrders(router, ctx, { from: "2026-12-05", to: "2026-12-05" });
    expect(file).toMatchObject({ rows: MAX_EXPORT_ROWS, truncated: true, filename: `${slug}-orders-2026-12-05.csv` });
    const lines = parse(file.csv);
    expect(lines).toHaveLength(MAX_EXPORT_ROWS + 2);
    expect(lines.at(-1)).toEqual([`Stopped at ${MAX_EXPORT_ROWS} orders. Choose fewer days to get the rest.`]);
  });
});

describe("daily summary and items sold", () => {
  it("has the report's figures per day and a total", async () => {
    const report = await getSalesReport(router, boss, DECEMBER);
    const file = await exportDailySummary(router, boss, DECEMBER);
    expect(file).toMatchObject({ filename: "testdiner-daily-summary-2026-12-01-to-2026-12-02.csv", rows: 2 });
    const [header, ...rows] = parse(file.csv);
    expect(header).toEqual(["Date", "Orders placed", "Completed orders", "Completed sales (PKR)", "Cash collected (PKR)", "Refunds (PKR)", "Net cash (PKR)"]);
    expect(rows).toEqual([
      ...report.byDay.map((d) => [d.date, String(d.placed), String(d.completed), money(d.salesMinor), money(d.cashMinor), money(d.refundsMinor), money(d.cashMinor - d.refundsMinor)]),
      ["Total", "7", "5", "3500.00", "3150.00", "300.00", "2850.00"],
    ]);
  });

  it("lists every item sold in completed orders", async () => {
    const file = await exportItemsSold(router, boss, DECEMBER);
    expect(file.filename).toBe("testdiner-items-sold-2026-12-01-to-2026-12-02.csv");
    expect(parse(file.csv)).toEqual([
      ["Item", "Size", "Quantity sold", "Revenue (PKR)"],
      ["Diner Burger", "", "6", "3000.00"],
      ["Diner Fries", "Small", "1", "200.00"],
    ]);
  });

  it("names a single day once", async () => {
    expect((await exportItemsSold(router, boss, { from: "2026-12-01", to: "2026-12-01" })).filename).toBe("testdiner-items-sold-2026-12-01.csv");
  });
});

describe("who can download what", () => {
  it("gives a branch manager only their branches", async () => {
    const rows = parse((await exportOrders(router, manager, DECEMBER)).csv).slice(1);
    expect(rows).toHaveLength(3);
    expect(new Set(rows.map((r) => r[3]))).toEqual(new Set(["Uptown"]));
    expect((await fails(exportOrders(router, manager, { ...DECEMBER, branchId: MAIN }))).code).toBe("NOT_FOUND");
  });

  it("filters to one branch", async () => {
    const rows = parse((await exportOrders(router, boss, { ...DECEMBER, branchId: MAIN })).csv).slice(1);
    expect(rows.length).toBe(4);
    expect(new Set(rows.map((r) => r[3]))).toEqual(new Set(["Main"]));
  });

  it("refuses cashiers and kitchen staff, and never mixes businesses", async () => {
    for (const ctx of [cashier, kitchen]) {
      for (const kind of ["orders", "daily", "items"]) expect((await fails(exportReport(router, ctx, kind, DECEMBER))).code).toBe("FORBIDDEN");
    }
    expect((await fails(exportOrders(router, grillOwner, { ...DECEMBER, branchId: MAIN }))).code).toBe("NOT_FOUND");
    expect((await exportOrders(router, grillOwner, DECEMBER)).rows).toBe(0);
    expect((await exportItemsSold(router, grillOwner, DECEMBER)).rows).toBe(0);
  });

  it("checks dates like the report, and refuses unknown files", async () => {
    expect((await fails(exportOrders(router, boss, { from: "2026-12-02", to: "2026-12-01" }))).fields).toEqual({ to: "The end date can't be before the start date." });
    expect((await fails(exportItemsSold(router, boss, { from: "2026-01-01", to: "2026-04-03" }))).fields).toEqual({ to: "Choose at most 92 days." });
    expect((await fails(exportReport(router, boss, "customers", DECEMBER))).code).toBe("NOT_FOUND");
  });
});

// Restaurant dashboard (spec 11.7, 13.4) as the runtime roles. Each test builds its own fresh
// business with two branches and a known set of orders, at a fixed "now" (15 December 2026,
// 12:00 in Karachi), so other tests running at the same time never change the counts.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import {
  createDeploymentRouter, getDashboard, getSalesReport, permissionsFor, type AppError, type TenantContext, type TenantRole,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 2 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 6 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 2 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const DEPLOYMENT = "00000000-0000-4000-c000-000000000001";
const PLATFORM_OWNER = "00000000-0000-4000-d000-000000000001";
const router = createDeploymentRouter({ [DEPLOYMENT]: app });
const deps = { router, platform };
const NOW = new Date("2026-12-15T07:00:00Z"); // Tuesday 15 December, 12:00 in Karachi
const fails = async (p: Promise<unknown>) => (await p.then(() => { throw new Error("expected a refusal"); }, (e: AppError) => e));

type Status = "placed" | "accepted" | "preparing" | "ready" | "out_for_delivery" | "completed" | "rejected" | "cancelled";

/** An active business in Karachi with Main (open around the clock) and Second (no hours yet). */
async function shop() {
  const slug = `dash-${randomUUID().slice(0, 8)}`;
  const { rows: [t] } = await owner.query<{ id: string }>(
    `insert into platform.tenants (name, slug, deployment_id, status, created_by) values ('Dash Test', $1, $2, 'active', $3) returning id`,
    [slug, DEPLOYMENT, PLATFORM_OWNER]);
  const id = t!.id;
  const main = randomUUID();
  const second = randomUUID();
  await owner.query("insert into app.tenants (id) values ($1)", [id]);
  await owner.query("insert into app.business_settings (tenant_id, currency, timezone) values ($1, 'PKR', 'Asia/Karachi')", [id]);
  await owner.query(
    `insert into app.branches (tenant_id, id, name, slug, created_at) values ($1, $2, 'Main', 'main', now() - interval '1 minute'), ($1, $3, 'Second', 'second', now())`,
    [id, main, second]);
  await owner.query(
    `insert into app.branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at, closes_next_day)
     select $1, $2, d, '00:00', '00:00', true from generate_series(1, 7) d`, [id, main]);
  await owner.query(
    "insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary, verified_at) values ($1, $2, 'platform_subdomain', 'active', true, true, now())",
    [id, `${slug}.localhost`]);

  const as = (role: TenantRole, branches: string[] | "all" = "all"): TenantContext => ({
    tenantId: id, slug, name: "Dash Test", tenantStatus: "active", deploymentId: DEPLOYMENT, routingRevision: 1,
    actorId: PLATFORM_OWNER, role, permissions: new Set(permissionsFor(role)), allowedBranchIds: branches,
  });

  let number = 0;
  /** An order on a branch, `at` a time, with optional cash recorded. */
  const order = async (branch: string, status: Status, at: string, total: number, paid = false) => {
    const orderId = randomUUID();
    await owner.query(
      `insert into app.orders (tenant_id, id, branch_id, order_number, fulfillment_type, status, currency, subtotal_minor, total_minor,
                               payment_status, customer_snapshot, created_at, updated_at)
       values ($1, $2, $3, $4, 'pickup', $5, 'PKR', $6, $6, $7, '{"name":"Ayesha","phone":"03001234567"}', $8, $8)`,
      [id, orderId, branch, ++number, status, total, paid ? "paid" : "unpaid", at]);
    await owner.query(
      `insert into app.order_items (tenant_id, order_id, name_snapshot, base_price_minor, unit_price_minor, quantity, line_total_minor)
       values ($1, $2, 'Wrap', $3, $3, 1, $3)`, [id, orderId, total]);
    if (paid) {
      await owner.query(
        `insert into app.payments (tenant_id, order_id, method, amount_minor, currency, status, recorded_at) values ($1, $2, 'cash', $3, 'PKR', 'paid', $4)`,
        [id, orderId, total, at]);
    }
    return orderId;
  };
  return { id, slug, main, second, as, order };
}

/** A typical morning: two waiting, three in progress or ready, two completed today, a refund owed, and yesterday's sales. */
async function busyMorning() {
  const s = await shop();
  await s.order(s.main, "placed", "2026-12-15 06:50Z", 1000); // waiting 10 minutes
  await s.order(s.main, "placed", "2026-12-15 06:58Z", 1200);
  await s.order(s.main, "accepted", "2026-12-15 06:30Z", 900);
  await s.order(s.second, "preparing", "2026-12-15 06:20Z", 800);
  await s.order(s.main, "ready", "2026-12-15 06:10Z", 700);
  await s.order(s.main, "completed", "2026-12-15 05:00Z", 1500); // today, not paid
  await s.order(s.main, "completed", "2026-12-15 05:30Z", 2500, true); // today, paid
  await s.order(s.second, "completed", "2026-12-15 04:00Z", 3000, true); // today, paid, Second
  await s.order(s.main, "cancelled", "2026-12-14 10:00Z", 600, true); // refund owed
  await s.order(s.main, "completed", "2026-12-14 08:00Z", 2000, true); // yesterday
  await s.order(s.main, "completed", "2026-12-14 09:00Z", 1000); // yesterday, not paid (not "today")
  return s;
}

describe("the owner's dashboard", () => {
  it("counts the queue, what needs attention and today's sales", async () => {
    const s = await busyMorning();
    const d = await getDashboard(deps, s.as("owner"), {}, NOW);
    expect(d).toMatchObject({
      timezone: "Asia/Karachi", currency: "PKR", today: "2026-12-15", storefrontHost: `${s.slug}.localhost`, branchId: null,
      queue: { new: 2, active: 2, ready: 1, oldestNewAt: new Date("2026-12-15T06:50:00Z") },
      refundsOwed: 1,
      unpaidToday: { count: 1, totalMinor: 1500 },
      failedEmails: 0,
    });
    expect(d.branches.map((b) => b.name)).toEqual(["Main", "Second"]);
    expect(d.latest.map((o) => o.orderNumber)).toEqual([2, 1, 3, 4, 5]);
    expect(d.latest[0]).toMatchObject({ status: "placed", totalMinor: 1200, customerName: "Ayesha", branchName: "Main" });

    expect(d.sales!.today).toMatchObject({ from: "2026-12-15", to: "2026-12-15", placed: { count: 8 }, completed: { count: 3, totalMinor: 7000 }, cash: { amountMinor: 5500 } });
    expect(d.sales!.yesterday).toMatchObject({ from: "2026-12-14", placed: { count: 3 }, completed: { count: 2, totalMinor: 3000 } });
    expect(d.sales!.week).toMatchObject({ from: "2026-12-09", to: "2026-12-15", completed: { count: 5, totalMinor: 10000 } });
    expect(d.sales!.week.byDay.map((x) => x.salesMinor)).toEqual([0, 0, 0, 0, 0, 3000, 7000]);
    // The same figures as the Reports page.
    expect(d.sales!.today).toEqual(await getSalesReport(router, s.as("owner"), { from: "2026-12-15", to: "2026-12-15" }));
  });

  it("matches the orders in the database", async () => {
    const s = await busyMorning();
    const d = await getDashboard(deps, s.as("owner"), {}, NOW);
    const { rows: [q] } = await owner.query(
      `select count(*) filter (where status = 'placed')::int as n_new,
              count(*) filter (where status in ('accepted', 'preparing'))::int as n_active,
              count(*) filter (where status in ('ready', 'out_for_delivery'))::int as n_ready,
              count(*) filter (where status = 'cancelled' and payment_status = 'paid')::int as owed
         from app.orders where tenant_id = $1`, [s.id]);
    expect([d.queue.new, d.queue.active, d.queue.ready, d.refundsOwed]).toEqual([q.n_new, q.n_active, q.n_ready, q.owed]);
  });

  it("shows whether each branch is taking orders", async () => {
    const s = await busyMorning();
    await owner.query("update app.branches set ordering_paused = true where tenant_id = $1 and id = $2", [s.id, s.main]);
    const d = await getDashboard(deps, s.as("owner"), {}, NOW);
    expect(d.status).toEqual([
      expect.objectContaining({ name: "Main", active: true, hasHours: true, orderingPaused: true, state: expect.objectContaining({ open: true }) }),
      expect.objectContaining({ name: "Second", hasHours: false, orderingPaused: false, state: expect.objectContaining({ open: false }) }),
    ]);
  });

  it("filters to one branch", async () => {
    const s = await busyMorning();
    const d = await getDashboard(deps, s.as("owner"), { branchId: s.second }, NOW);
    expect(d).toMatchObject({ branchId: s.second, queue: { new: 0, active: 1, ready: 0, oldestNewAt: null }, refundsOwed: 0, unpaidToday: { count: 0, totalMinor: 0 } });
    expect(d.status.map((b) => b.name)).toEqual(["Second"]);
    expect(d.branches).toHaveLength(2); // still offered in the filter
    expect(d.latest.map((o) => o.branchName)).toEqual(["Second", "Second"]);
    expect(d.sales!.today).toMatchObject({ branchId: s.second, completed: { count: 1, totalMinor: 3000 } });
  });

  it("is calm for a business with no orders", async () => {
    const s = await shop();
    const d = await getDashboard(deps, s.as("owner"), {}, NOW);
    expect(d).toMatchObject({ queue: { new: 0, active: 0, ready: 0, oldestNewAt: null }, refundsOwed: 0, unpaidToday: { count: 0 }, latest: [] });
    expect(d.sales!.today.completed.averageMinor).toBeNull();
  });
});

describe("who sees what", () => {
  it("shows a branch manager only their branch, with no email problems", async () => {
    const s = await busyMorning();
    const d = await getDashboard(deps, s.as("branch_manager", [s.second]), {}, NOW);
    expect(d.branches.map((b) => b.name)).toEqual(["Second"]);
    expect(d).toMatchObject({ queue: { new: 0, active: 1, ready: 0 }, refundsOwed: 0, failedEmails: null });
    expect(d.sales!.today.completed.totalMinor).toBe(3000);
    expect((await fails(getDashboard(deps, s.as("branch_manager", [s.second]), { branchId: s.main }, NOW))).code).toBe("NOT_FOUND");
  });

  it("gives cashiers counts and totals but no sales, and the kitchen no money at all", async () => {
    const s = await busyMorning();
    const cashier = await getDashboard(deps, s.as("cashier"), {}, NOW);
    expect(cashier).toMatchObject({ queue: { new: 2 }, refundsOwed: 1, unpaidToday: { count: 1 }, failedEmails: null, sales: null });
    expect(cashier.latest[0]!.totalMinor).toBe(1200);

    const kitchen = await getDashboard(deps, s.as("kitchen"), {}, NOW);
    expect(kitchen).toMatchObject({ queue: { new: 2, active: 2, ready: 1 }, refundsOwed: null, unpaidToday: null, failedEmails: null, sales: null });
    expect(kitchen.latest.every((o) => o.totalMinor === null && o.paymentStatus === null)).toBe(true);
  });

  it("refuses people without order access, and never mixes businesses", async () => {
    const a = await busyMorning();
    const b = await shop();
    const noOrders: TenantContext = { ...b.as("owner"), permissions: new Set(["menu.read"]) };
    expect((await fails(getDashboard(deps, noOrders, {}, NOW))).code).toBe("FORBIDDEN");
    expect((await fails(getDashboard(deps, b.as("owner"), { branchId: a.main }, NOW))).code).toBe("NOT_FOUND");
    expect((await fails(getDashboard(deps, b.as("owner"), { branchId: "nope" }, NOW))).code).toBe("NOT_FOUND");
    const other = await getDashboard(deps, b.as("owner"), {}, NOW);
    expect(other).toMatchObject({ queue: { new: 0, active: 0, ready: 0 }, latest: [], refundsOwed: 0 });
    expect(other.sales!.today.placed.count).toBe(0);
  });
});

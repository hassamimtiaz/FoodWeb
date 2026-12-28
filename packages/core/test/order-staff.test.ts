// Staff order handling (spec 11.3, 11.5; M4 ORD-003, FE-004) as the runtime roles. Orders are
// placed on Test Diner through checkout, then moved by its fixture staff: owner, cashier,
// kitchen, and a branch manager who only has the Uptown branch. Queue counts are checked as
// differences on Main; payments.test.ts, which runs at the same time, only orders at Uptown.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  changeOrderStatus, createDeploymentRouter, getStaffOrder, listOrders, placeOrder, requireTenantAccess, resolvePrincipal,
  resolveSite, type AppError, type Site, type TenantContext,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 2 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 6 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 1 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const ISSUER = "http://127.0.0.1:54321/auth/v1";
const router = createDeploymentRouter({ "00000000-0000-4000-c000-000000000001": app });
const DINER = "00000000-0000-4000-a000-00000000000e";
const GRILL = "00000000-0000-4000-a000-00000000000a";
const MAIN = "00000000-0000-4000-e000-0000000000e1";
const UPTOWN = "00000000-0000-4000-e000-0000000000e2";
const BURGER = "00000000-0000-4000-9000-0000000000e1";

let site: Site;
let ownerCtx: TenantContext;
let cashier: TenantContext;
let kitchen: TenantContext;
let manager: TenantContext; // Uptown only
let grillOwner: TenantContext;
beforeAll(async () => {
  const sign = (n: string, email: string) =>
    resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
  site = (await resolveSite(platform, "testdiner.localhost"))!;
  ownerCtx = await requireTenantAccess(platform, await sign("13", "owner.diner@example.test"), DINER);
  cashier = await requireTenantAccess(platform, await sign("14", "cashier.diner@example.test"), DINER);
  kitchen = await requireTenantAccess(platform, await sign("15", "kitchen.diner@example.test"), DINER);
  manager = await requireTenantAccess(platform, await sign("16", "manager.diner@example.test"), DINER);
  grillOwner = await requireTenantAccess(platform, await sign("02", "owner.grill@example.test"), GRILL);
});

/** One Diner Burger (500.00), placed as a guest. */
async function order(fulfillment: "pickup" | "delivery" = "pickup", branchId = MAIN) {
  const placed = await placeOrder(router, site, {
    branchId, fulfillment, idempotencyKey: randomUUID().replaceAll("-", ""),
    lines: [{ itemId: BURGER, variantId: null, optionIds: [], quantity: 1 }],
    customer: { name: "Queue Customer", phone: "+92 300 1111111", email: "queue@example.test" },
    address: fulfillment === "delivery" ? "5 Fake Street" : undefined,
    note: "No onions",
  });
  return placed.orderId;
}

const move = (ctx: TenantContext, orderId: string, to: string, expectedVersion: number, reason?: string) =>
  changeOrderStatus(router, ctx, { orderId, to, expectedVersion, reason });
const fails = async (p: Promise<unknown>) => (await p.then(() => { throw new Error("expected a refusal"); }, (e: AppError) => e));

describe("moving an order through its statuses", () => {
  it("takes a pickup order from placed to completed, with history and outbox events", async () => {
    const id = await order();
    expect(await move(cashier, id, "accepted", 1)).toMatchObject({ status: "accepted", version: 2 });
    expect(await move(kitchen, id, "preparing", 2)).toMatchObject({ status: "preparing", version: 3 });
    expect(await move(kitchen, id, "ready", 3)).toMatchObject({ status: "ready", version: 4 });
    expect(await move(cashier, id, "completed", 4)).toMatchObject({ status: "completed", version: 5 });

    const history = (await owner.query(
      "select from_status, to_status, actor_id, reason from app.order_status_history where tenant_id = $1 and order_id = $2 order by occurred_at, id",
      [DINER, id])).rows;
    expect(history.map((h) => `${h.from_status}>${h.to_status}`)).toEqual([
      "null>placed", "placed>accepted", "accepted>preparing", "preparing>ready", "ready>completed",
    ]);
    expect(history[0].actor_id).toBeNull();
    expect(history.slice(1).map((h) => h.actor_id)).toEqual([cashier.actorId, kitchen.actorId, kitchen.actorId, cashier.actorId]);

    const events = (await owner.query(
      "select dedupe_key, payload from app.outbox_events where tenant_id = $1 and aggregate_id = $2 and type = 'order.status_changed' order by created_at, dedupe_key",
      [DINER, id])).rows;
    expect(events.map((e) => e.dedupe_key).sort()).toEqual([2, 3, 4, 5].map((v) => `order.status_changed:${id}:${v}`));
    expect(events.find((e) => e.payload.to === "completed")?.payload).toMatchObject({ from: "ready", branchId: MAIN, version: 5 });
  });

  it("sends a delivery order out before completing it; a pickup order can't go out", async () => {
    const delivery = await order("delivery");
    await move(cashier, delivery, "accepted", 1);
    await move(kitchen, delivery, "preparing", 2);
    await move(kitchen, delivery, "ready", 3);
    expect((await fails(move(cashier, delivery, "completed", 4))).code).toBe("VALIDATION_FAILED");
    await move(cashier, delivery, "out_for_delivery", 4);
    expect(await move(cashier, delivery, "completed", 5)).toMatchObject({ status: "completed", version: 6 });

    const pickup = await order("pickup");
    await move(ownerCtx, pickup, "accepted", 1);
    await move(ownerCtx, pickup, "preparing", 2);
    await move(ownerCtx, pickup, "ready", 3);
    expect((await fails(move(ownerCtx, pickup, "out_for_delivery", 4))).code).toBe("VALIDATION_FAILED");
  });

  it("never skips a step or moves a finished order", async () => {
    const id = await order();
    expect((await fails(move(ownerCtx, id, "ready", 1))).code).toBe("VALIDATION_FAILED");
    expect((await fails(move(ownerCtx, id, "completed", 1))).code).toBe("VALIDATION_FAILED");
    expect((await fails(move(ownerCtx, id, "nonsense", 1))).code).toBe("VALIDATION_FAILED");
    await move(ownerCtx, id, "rejected", 1, "Out of buns");
    for (const to of ["accepted", "cancelled", "placed"]) {
      expect((await fails(move(ownerCtx, id, to, 2, "Again"))).code).toBe("VALIDATION_FAILED");
    }
  });
});

describe("who may do what", () => {
  it("keeps each role to its own steps", async () => {
    const id = await order();
    expect((await fails(move(kitchen, id, "accepted", 1))).code).toBe("FORBIDDEN");
    expect((await fails(move(kitchen, id, "rejected", 1, "No"))).code).toBe("FORBIDDEN");
    await move(cashier, id, "accepted", 1);
    expect((await fails(move(cashier, id, "preparing", 2))).code).toBe("FORBIDDEN");
    expect((await fails(move(cashier, id, "cancelled", 2, "Changed mind"))).code).toBe("FORBIDDEN");
    expect((await fails(move(kitchen, id, "cancelled", 2, "Changed mind"))).code).toBe("FORBIDDEN");
    expect(await move(ownerCtx, id, "cancelled", 2, "Customer called to cancel")).toMatchObject({ status: "cancelled", version: 3 });
  });

  it("needs a reason to reject or cancel, and keeps it in the history", async () => {
    const id = await order();
    const missing = await fails(move(cashier, id, "rejected", 1, "   "));
    expect(missing.code).toBe("VALIDATION_FAILED");
    expect(missing.fields?.reason).toBeTruthy();
    expect((await fails(move(cashier, id, "rejected", 1, "x".repeat(501)))).fields?.reason).toMatch(/500/);
    await move(cashier, id, "rejected", 1, "  Kitchen closing early  ");
    const { rows: [h] } = await owner.query(
      "select reason from app.order_status_history where tenant_id = $1 and order_id = $2 and to_status = 'rejected'", [DINER, id]);
    expect(h.reason).toBe("Kitchen closing early");
  });

  it("limits a branch manager to their own branch", async () => {
    const mainOrder = await order("pickup", MAIN);
    const uptownOrder = await order("pickup", UPTOWN);
    expect((await fails(getStaffOrder(router, platform, manager, mainOrder))).code).toBe("NOT_FOUND");
    expect((await fails(move(manager, mainOrder, "accepted", 1))).code).toBe("NOT_FOUND");
    expect((await fails(listOrders(router, manager, { branchId: MAIN }))).code).toBe("NOT_FOUND");

    const queue = await listOrders(router, manager, { tab: "new" });
    expect(queue.branches.map((b) => b.name)).toEqual(["Uptown"]);
    expect(queue.orders.every((o) => o.branchId === UPTOWN)).toBe(true);
    expect(queue.orders.some((o) => o.id === uptownOrder)).toBe(true);
    expect(await move(manager, uptownOrder, "cancelled", 1, "Duplicate order")).toMatchObject({ status: "cancelled", version: 2 });
  });

  it("treats another business's order as not found", async () => {
    const id = await order();
    expect((await fails(getStaffOrder(router, platform, grillOwner, id))).code).toBe("NOT_FOUND");
    expect((await fails(move(grillOwner, id, "accepted", 1))).code).toBe("NOT_FOUND");
    expect((await listOrders(router, grillOwner, { tab: "new" })).orders.some((o) => o.id === id)).toBe(false);
    expect((await fails(getStaffOrder(router, platform, ownerCtx, "not-a-uuid"))).code).toBe("NOT_FOUND");
  });
});

describe("conflicts (spec 11.5)", () => {
  it("refuses a change made from an out-of-date screen", async () => {
    const id = await order();
    await move(cashier, id, "accepted", 1);
    const stale = await fails(move(ownerCtx, id, "rejected", 1, "Too busy"));
    expect(stale.code).toBe("VERSION_CONFLICT");
    expect(stale.status).toBe(409);
    expect((await getStaffOrder(router, platform, ownerCtx, id)).status).toBe("accepted");
  });

  it("lets only one of two simultaneous changes win", async () => {
    const id = await order();
    const results = await Promise.allSettled([
      move(cashier, id, "accepted", 1),
      move(ownerCtx, id, "rejected", 1, "Too busy"),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((lost.reason as AppError).code).toBe("VERSION_CONFLICT");
    const { rows } = await owner.query(
      "select count(*)::int as n from app.order_status_history where tenant_id = $1 and order_id = $2", [DINER, id]);
    expect(rows[0].n).toBe(2);
  });
});

describe("what staff see", () => {
  it("shows the cashier the customer, totals and named timeline; the kitchen only names and items", async () => {
    const id = await order("delivery");
    await move(cashier, id, "accepted", 1);

    const front = await getStaffOrder(router, platform, cashier, id);
    expect(front).toMatchObject({
      status: "accepted", version: 2, fulfillment: "delivery", customerName: "Queue Customer", note: "No onions",
      customer: { phone: "+92 300 1111111", email: "queue@example.test", address: "5 Fake Street" },
      money: { subtotalMinor: 50000, deliveryMinor: 15000, totalMinor: 65000, paymentStatus: "unpaid" },
      totalMinor: 65000, itemCount: 1, branchName: "Main",
    });
    expect(front.items).toEqual([{ name: "Diner Burger", variantName: null, quantity: 1, lineTotalMinor: 50000, options: [] }]);
    expect(front.timeline.map((t) => [t.to, t.by])).toEqual([["placed", null], ["accepted", "cashier.diner@example.test"]]);
    expect(front.steps.map((s) => s.to)).toEqual([]); // preparing is the kitchen's; cancelling is a manager's

    const cook = await getStaffOrder(router, platform, kitchen, id);
    expect(cook.customer).toBeNull();
    expect(cook.money).toBeNull();
    expect(cook.totalMinor).toBeNull();
    expect(cook.items[0]!.lineTotalMinor).toBeNull();
    expect(cook.customerName).toBe("Queue Customer");
    expect(cook.note).toBe("No onions");
    expect(cook.steps.map((s) => s.to)).toEqual(["preparing"]);

    const boss = await getStaffOrder(router, platform, ownerCtx, id);
    expect(boss.steps.map((s) => s.to)).toEqual(["preparing", "cancelled"]);
  });

  it("counts each tab and keeps only today's finished orders in Done", async () => {
    const before = await listOrders(router, ownerCtx, { tab: "new", branchId: MAIN });
    const fresh = await order();
    const taken = await order();
    const turnedDown = await order();
    await move(cashier, taken, "accepted", 1);
    await move(cashier, turnedDown, "rejected", 1, "Sold out");

    const now = await listOrders(router, ownerCtx, { tab: "new", branchId: MAIN });
    expect(now.counts.new - before.counts.new).toBe(1);
    expect(now.counts.active - before.counts.active).toBe(1);
    expect(now.counts.done - before.counts.done).toBe(1);
    expect(now.orders.map((o) => o.id)).toContain(fresh);
    expect(now.orders.map((o) => o.id)).not.toContain(taken);
    // Oldest first, so the longest-waiting order is on top.
    const placed = now.orders.map((o) => o.placedAt.getTime());
    expect([...placed].sort((a, b) => a - b)).toEqual(placed);

    const done = await listOrders(router, ownerCtx, { tab: "done", branchId: MAIN });
    expect(done.orders[0]!.id).toBe(turnedDown);
    expect(done.timezone).toBe("Asia/Karachi");

    // Two days later, today's finished orders have left Done; open orders still count.
    const later = await listOrders(router, ownerCtx, { tab: "done", branchId: MAIN }, new Date(Date.now() + 2 * 86_400_000));
    expect(later.orders.some((o) => o.id === turnedDown)).toBe(false);
    expect(later.counts.new).toBe(now.counts.new);

    expect((await listOrders(router, ownerCtx, { tab: "nonsense" })).tab).toBe("new");
    expect((await listOrders(router, ownerCtx, { branchId: UPTOWN, tab: "new" })).orders.every((o) => o.branchId === UPTOWN)).toBe(true);
    expect((await listOrders(router, kitchen, { tab: "new" })).orders.every((o) => o.totalMinor === null)).toBe(true);
  });
});

describe("database grants", () => {
  it("lets the runtime login change only status, version and updated_at on orders", async () => {
    const id = await order();
    const client = await app.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.tenant_id', $1, true)", [DINER]);
      await expect(client.query("update app.orders set total_minor = 1 where tenant_id = $1 and id = $2", [DINER, id]))
        .rejects.toThrow(/permission denied/);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});

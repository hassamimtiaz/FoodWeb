// Cash payments, refunds and the receipt (spec 11.3, 11.6; M4 PAY-001) as the runtime roles.
// Orders are placed at Test Diner's Uptown branch through checkout and handled by its fixture
// staff: owner, cashier and kitchen. Uptown keeps them apart from order-staff.test.ts, which
// counts Main's queue while this file runs. Branch scope is shared with that file's tests.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  changeOrderStatus, createDeploymentRouter, getReceipt, getStaffOrder, placeOrder, recordCashPayment, recordCashRefund,
  requireTenantAccess, resolvePrincipal, resolveSite, type AppError, type Site, type TenantContext,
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
const UPTOWN = "00000000-0000-4000-e000-0000000000e2";
const BURGER = "00000000-0000-4000-9000-0000000000e1";

let site: Site;
let boss: TenantContext;
let cashier: TenantContext;
let kitchen: TenantContext;
let grillOwner: TenantContext;
beforeAll(async () => {
  const sign = (n: string, email: string) =>
    resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
  site = (await resolveSite(platform, "testdiner.localhost"))!;
  boss = await requireTenantAccess(platform, await sign("13", "owner.diner@example.test"), DINER);
  cashier = await requireTenantAccess(platform, await sign("14", "cashier.diner@example.test"), DINER);
  kitchen = await requireTenantAccess(platform, await sign("15", "kitchen.diner@example.test"), DINER);
  grillOwner = await requireTenantAccess(platform, await sign("02", "owner.grill@example.test"), GRILL);
});

/** One Diner Burger (500.00) at Uptown, moved on to `status` by the owner. */
async function order(status: "placed" | "accepted" | "ready" = "accepted", fulfillment: "pickup" | "delivery" = "pickup") {
  const { orderId } = await placeOrder(router, site, {
    branchId: UPTOWN, fulfillment, idempotencyKey: randomUUID().replaceAll("-", ""),
    lines: [{ itemId: BURGER, variantId: null, optionIds: [], quantity: 1 }],
    customer: { name: "Cash Customer", phone: "+92 300 3333333" },
    address: fulfillment === "delivery" ? "7 Fake Street" : undefined,
  });
  const steps = { placed: [], accepted: ["accepted"], ready: ["accepted", "preparing", "ready"] }[status];
  for (const [i, to] of steps.entries()) await changeOrderStatus(router, boss, { orderId, to, expectedVersion: i + 1 });
  return { id: orderId, version: steps.length + 1 };
}

const fails = async (p: Promise<unknown>) => (await p.then(() => { throw new Error("expected a refusal"); }, (e: AppError) => e));
const row = async (sql: string, id: string) => (await owner.query(sql, [DINER, id])).rows;
const payment = (id: string) => row("select status, recorded_by, recorded_at from app.payments where tenant_id = $1 and order_id = $2", id);
const refunds = (id: string) => row("select amount_minor::int as amount, reason, recorded_by from app.refunds where tenant_id = $1 and order_id = $2", id);
const events = (id: string, type: string) =>
  owner.query("select payload from app.outbox_events where tenant_id = $1 and aggregate_id = $2 and type = $3", [DINER, id, type]).then((r) => r.rows);

describe("recording cash received", () => {
  it("marks the payment paid with who and when, once", async () => {
    const o = await order("accepted");
    expect(await recordCashPayment(router, cashier, o.id)).toEqual({ paymentStatus: "paid", alreadyRecorded: false });
    const [p] = await payment(o.id);
    expect(p).toMatchObject({ status: "paid", recorded_by: cashier.actorId });
    expect(p.recorded_at).toBeInstanceOf(Date);
    expect((await row("select payment_status from app.orders where tenant_id = $1 and id = $2", o.id))[0].payment_status).toBe("paid");
    expect((await events(o.id, "payment.recorded"))[0].payload).toMatchObject({ amountMinor: 50000, currency: "PKR", branchId: UPTOWN });

    // Pressing again, by anyone allowed, changes nothing.
    expect(await recordCashPayment(router, boss, o.id)).toEqual({ paymentStatus: "paid", alreadyRecorded: true });
    expect((await payment(o.id))[0].recorded_by).toBe(cashier.actorId);
    expect(await events(o.id, "payment.recorded")).toHaveLength(1);
    // Recording cash doesn't change the order's version, so other screens aren't made stale.
    expect((await changeOrderStatus(router, kitchen, { orderId: o.id, to: "preparing", expectedVersion: o.version })).status).toBe("preparing");
  });

  it("is refused before the order is taken, after it's turned down, for the kitchen and for another business", async () => {
    const placed = await order("placed");
    expect((await fails(recordCashPayment(router, cashier, placed.id))).message).toMatch(/Accept the order/);
    await changeOrderStatus(router, cashier, { orderId: placed.id, to: "rejected", expectedVersion: 1, reason: "Closed" });
    expect((await fails(recordCashPayment(router, cashier, placed.id))).code).toBe("VALIDATION_FAILED");

    const o = await order("accepted");
    expect((await fails(recordCashPayment(router, kitchen, o.id))).code).toBe("FORBIDDEN");
    expect((await fails(recordCashPayment(router, grillOwner, o.id))).code).toBe("NOT_FOUND");
    expect((await fails(recordCashPayment(router, cashier, "not-a-uuid"))).code).toBe("NOT_FOUND");
    expect((await payment(o.id))[0].status).toBe("pending");
  });

  it("records only once when two people press at the same moment", async () => {
    const o = await order("accepted");
    const results = await Promise.all([recordCashPayment(router, cashier, o.id), recordCashPayment(router, boss, o.id)]);
    expect(results.map((r) => r.alreadyRecorded).sort()).toEqual([false, true]);
    expect(await events(o.id, "payment.recorded")).toHaveLength(1);
  });

  it("can be recorded in the same change as completing the order", async () => {
    const o = await order("ready");
    const done = await changeOrderStatus(router, cashier, { orderId: o.id, to: "completed", expectedVersion: o.version, cashReceived: true });
    expect(done).toEqual({ status: "completed", version: o.version + 1, paymentStatus: "paid" });
    expect((await payment(o.id))[0].recorded_by).toBe(cashier.actorId);

    // Completing without it leaves the order unpaid, and cash can still be recorded after.
    const later = await order("ready");
    expect((await changeOrderStatus(router, cashier, { orderId: later.id, to: "completed", expectedVersion: later.version })).paymentStatus).toBe("unpaid");
    expect((await recordCashPayment(router, cashier, later.id)).alreadyRecorded).toBe(false);
  });
});

describe("cancelling a paid order (spec 11.3)", () => {
  it("must say whether the cash was given back", async () => {
    const o = await order("accepted");
    await recordCashPayment(router, cashier, o.id);
    const missing = await fails(changeOrderStatus(router, boss, { orderId: o.id, to: "cancelled", expectedVersion: o.version, reason: "Kitchen fire" }));
    expect(missing.code).toBe("VALIDATION_FAILED");
    expect(missing.fields?.cashReturned).toBeTruthy();
    expect((await row("select status from app.orders where tenant_id = $1 and id = $2", o.id))[0].status).toBe("accepted");
  });

  it("records the cash as given back in the same change", async () => {
    const o = await order("accepted");
    await recordCashPayment(router, cashier, o.id);
    const cancelled = await changeOrderStatus(router, boss, {
      orderId: o.id, to: "cancelled", expectedVersion: o.version, reason: "Kitchen fire", cashReturned: true,
    });
    expect(cancelled).toMatchObject({ status: "cancelled", paymentStatus: "refunded" });
    expect(await refunds(o.id)).toEqual([{ amount: 50000, reason: "Kitchen fire", recorded_by: boss.actorId }]);
    // The payment stays recorded as collected; the refund is its own row.
    expect((await payment(o.id))[0].status).toBe("paid");
    expect(await events(o.id, "payment.refunded")).toHaveLength(1);
  });

  it("keeps a refund owed until a manager records the cash as given back", async () => {
    const o = await order("accepted");
    await recordCashPayment(router, cashier, o.id);
    await changeOrderStatus(router, boss, { orderId: o.id, to: "cancelled", expectedVersion: o.version, reason: "Customer left", cashReturned: false });

    const owed = await getStaffOrder(router, platform, boss, o.id);
    expect(owed).toMatchObject({ status: "cancelled", paymentStatus: "paid", canRecordRefund: true, canRecordCash: false });
    expect((await getStaffOrder(router, platform, cashier, o.id)).canRecordRefund).toBe(false);

    expect((await fails(recordCashRefund(router, cashier, o.id, "Gave it back"))).code).toBe("FORBIDDEN");
    expect((await fails(recordCashRefund(router, boss, o.id, "  "))).fields?.reason).toBeTruthy();
    expect(await recordCashRefund(router, boss, o.id, "Customer came back for it")).toEqual({ paymentStatus: "refunded", alreadyRecorded: false });
    expect(await recordCashRefund(router, boss, o.id, "Again")).toEqual({ paymentStatus: "refunded", alreadyRecorded: true });
    expect(await refunds(o.id)).toHaveLength(1);
  });

  it("gives no refund for an order that wasn't cancelled or wasn't paid", async () => {
    const paid = await order("ready");
    await changeOrderStatus(router, cashier, { orderId: paid.id, to: "completed", expectedVersion: paid.version, cashReceived: true });
    expect((await fails(recordCashRefund(router, boss, paid.id, "Complaint"))).code).toBe("VALIDATION_FAILED");

    const unpaid = await order("accepted");
    await changeOrderStatus(router, boss, { orderId: unpaid.id, to: "cancelled", expectedVersion: unpaid.version, reason: "No show" });
    expect((await fails(recordCashRefund(router, boss, unpaid.id, "Nothing to return"))).code).toBe("VALIDATION_FAILED");
    expect((await getStaffOrder(router, platform, boss, unpaid.id)).paymentStatus).toBe("unpaid");
  });
});

describe("what staff see", () => {
  it("names who recorded the cash and the refund, for front-of-house staff only", async () => {
    const o = await order("accepted");
    expect((await getStaffOrder(router, platform, cashier, o.id)).canRecordCash).toBe(true);
    await recordCashPayment(router, cashier, o.id);
    await changeOrderStatus(router, boss, { orderId: o.id, to: "cancelled", expectedVersion: o.version, reason: "Wrong order", cashReturned: true });

    const view = await getStaffOrder(router, platform, boss, o.id);
    expect(view.money?.paid?.by).toBe("cashier.diner@example.test");
    expect(view.money?.refund).toMatchObject({ by: "owner.diner@example.test", reason: "Wrong order", amountMinor: 50000 });
    expect(view.paymentStatus).toBe("refunded");

    const cook = await getStaffOrder(router, platform, kitchen, o.id);
    expect(cook.money).toBeNull();
    expect(cook.paymentStatus).toBeNull();
    expect(cook.canRecordCash).toBe(false);
  });

  it("prints a receipt from the order's own copies, for front-of-house staff", async () => {
    const o = await order("ready", "delivery");
    await changeOrderStatus(router, cashier, { orderId: o.id, to: "out_for_delivery", expectedVersion: o.version });
    const unpaid = await getReceipt(router, cashier, o.id);
    expect(unpaid).toMatchObject({
      businessName: "Test Diner", branchName: "Uptown", branchAddress: "12 Fake Road", customerName: "Cash Customer",
      deliveryAddress: "7 Fake Street", fulfillment: "delivery", subtotalMinor: 50000, deliveryMinor: 15000, totalMinor: 65000,
      currency: "PKR", paymentStatus: "unpaid", paidAt: null, timezone: "Asia/Karachi",
    });
    expect(unpaid.businessPhone).toBeTruthy();
    expect(unpaid.items).toEqual([{ name: "Diner Burger", variantName: null, quantity: 1, unitPriceMinor: 50000, lineTotalMinor: 50000, options: [] }]);

    await recordCashPayment(router, cashier, o.id);
    expect((await getReceipt(router, boss, o.id)).paidAt).toBeInstanceOf(Date);
    expect((await fails(getReceipt(router, kitchen, o.id))).code).toBe("FORBIDDEN");
    expect((await fails(getReceipt(router, grillOwner, o.id))).code).toBe("NOT_FOUND");
  });
});

describe("database rules", () => {
  it("lets the runtime login change only a payment's status and who/when, and never change or delete a refund", async () => {
    const o = await order("accepted");
    await recordCashPayment(router, cashier, o.id);
    await changeOrderStatus(router, boss, { orderId: o.id, to: "cancelled", expectedVersion: o.version, reason: "Test", cashReturned: true });
    for (const sql of [
      "update app.payments set amount_minor = 1 where tenant_id = $1 and order_id = $2",
      "update app.refunds set amount_minor = 1 where tenant_id = $1 and order_id = $2",
      "delete from app.refunds where tenant_id = $1 and order_id = $2",
      "delete from app.payments where tenant_id = $1 and order_id = $2",
    ]) {
      const client = await app.connect();
      try {
        await client.query("begin");
        await client.query("select set_config('app.tenant_id', $1, true)", [DINER]);
        await expect(client.query(sql, [DINER, o.id])).rejects.toThrow(/permission denied/);
      } finally {
        await client.query("rollback");
        client.release();
      }
    }
  });

  it("keeps each business's refunds to itself", async () => {
    const o = await order("accepted");
    await recordCashPayment(router, cashier, o.id);
    await changeOrderStatus(router, boss, { orderId: o.id, to: "cancelled", expectedVersion: o.version, reason: "Test", cashReturned: true });
    const client = await app.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.tenant_id', $1, true)", [GRILL]);
      expect((await client.query("select count(*)::int as n from app.refunds where order_id = $1", [o.id])).rows[0].n).toBe(0);
      await client.query("select set_config('app.tenant_id', '', true)");
      expect((await client.query("select count(*)::int as n from app.refunds")).rows[0].n).toBe(0);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});

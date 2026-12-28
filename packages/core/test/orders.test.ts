// Guest checkout (spec 11.2, 11.4; M4 ORD-001, ORD-002) as the runtime roles. Each test
// builds its own active business, open around the clock, created by the fixture platform
// owner so the fixture cleanup removes it.
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { createDeploymentRouter, getOrderByTracking, getQuote, placeOrder, resolveSite, type CheckoutInput, type Site } from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 2 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 12 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 2 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const DEPLOYMENT = "00000000-0000-4000-c000-000000000001";
const router = createDeploymentRouter({ [DEPLOYMENT]: app });
const PLATFORM_OWNER = "00000000-0000-4000-d000-000000000001";
const PIZZA_ITEM = "00000000-0000-4000-9000-0000000000b1";

type Shop = {
  site: Site; id: string; branchId: string;
  burger: string; fries: string; small: string; large: string; extra: string; mayo: string; ketchup: string;
};

/** An active business with one branch (pickup and delivery, fee 50.00), open all week. */
async function shop(): Promise<Shop> {
  const slug = `order-${randomUUID().slice(0, 8)}`;
  const { rows: [t] } = await owner.query<{ id: string }>(
    `insert into platform.tenants (name, slug, deployment_id, status, created_by) values ('Order Test', $1, $2, 'active', $3) returning id`,
    [slug, DEPLOYMENT, PLATFORM_OWNER]);
  const id = t!.id;
  await owner.query(
    `insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary, verified_at)
     values ($1, $2, 'platform_subdomain', 'active', true, true, now())`, [id, `${slug}.localhost`]);
  const [branchId, cat, burger, fries, small, large, sauces, extra, mayo, dips, ketchup] =
    Array.from({ length: 11 }, () => randomUUID()) as [string, string, string, string, string, string, string, string, string, string, string];
  const q = (sql: string, values: unknown[]) => owner.query(sql, values);
  await q("insert into app.tenants (id) values ($1)", [id]);
  await q("insert into app.business_settings (tenant_id, currency, timezone) values ($1, 'PKR', 'Asia/Karachi')", [id]);
  await q(`insert into app.branches (tenant_id, id, name, slug, address, pickup_enabled, delivery_enabled, delivery_fee_minor)
           values ($1, $2, 'Main', 'main', '1 Fake Street', true, true, 5000)`, [id, branchId]);
  for (let day = 1; day <= 7; day++) {
    await q(`insert into app.branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at, closes_next_day)
             values ($1, $2, $3, '00:00', '00:00', true)`, [id, branchId, day]);
  }
  await q("insert into app.categories (tenant_id, id, name, slug, published) values ($1, $2, 'Mains', 'mains', true)", [id, cat]);
  await q(`insert into app.menu_items (tenant_id, id, category_id, name, slug, base_price_minor, published) values
           ($1, $2, $4, 'Fake Burger', 'fake-burger', 35000, true), ($1, $3, $4, 'Fake Fries', 'fake-fries', 15000, true)`,
    [id, burger, fries, cat]);
  await q(`insert into app.item_variants (tenant_id, id, item_id, name, price_delta_minor, sort_order) values
           ($1, $2, $4, 'Small', 0, 1), ($1, $3, $4, 'Large', 10000, 2)`, [id, small, large, fries]);
  await q(`insert into app.modifier_groups (tenant_id, id, name, min_selections, max_selections) values
           ($1, $2, 'Sauces', 0, 2), ($1, $3, 'Dip', 1, 1)`, [id, sauces, dips]);
  await q(`insert into app.modifier_options (tenant_id, id, group_id, name, price_delta_minor, sort_order) values
           ($1, $2, $4, 'Extra sauce', 2000, 1), ($1, $3, $4, 'Mayo', 0, 2), ($1, $5, $6, 'Ketchup', 0, 1)`,
    [id, extra, mayo, sauces, ketchup, dips]);
  await q(`insert into app.item_modifier_groups (tenant_id, item_id, group_id) values ($1, $2, $3), ($1, $4, $5)`,
    [id, burger, sauces, fries, dips]);
  const site = (await resolveSite(platform, `${slug}.localhost`))!;
  return { site, id, branchId, burger, fries, small, large, extra, mayo, ketchup };
}

const key = () => randomUUID().replaceAll("-", "");
/** Two burgers with extra sauce and small fries with ketchup, for delivery: 89,000 + 5,000. */
const cart = (s: Shop) => ({
  branchId: s.branchId,
  fulfillment: "delivery" as const,
  lines: [
    { itemId: s.burger, variantId: null, optionIds: [s.extra], quantity: 2 },
    { itemId: s.fries, variantId: s.small, optionIds: [s.ketchup], quantity: 1 },
  ],
});
const checkout = (s: Shop, extra: Partial<CheckoutInput> = {}): CheckoutInput => ({
  ...cart(s), idempotencyKey: key(), customer: { name: "Fake Customer", phone: "+92 300 0000000" }, address: "2 Fake Road", ...extra,
});
const count = async (table: string, tenantId: string) =>
  (await owner.query(`select count(*)::int as n from app.${table} where tenant_id = $1`, [tenantId])).rows[0].n as number;

describe("quotes", () => {
  it("prices a cart from the menu and says the branch is open", async () => {
    const s = await shop();
    const { quote, ordering } = await getQuote(router, s.site, cart(s));
    expect(ordering).toEqual({ open: true });
    expect(quote).toMatchObject({ currency: "PKR", subtotalMinor: 89000, deliveryMinor: 5000, totalMinor: 94000, meetsMinimum: true });
    expect(quote.lines.map((l) => [l.name, l.variantName, l.unitPriceMinor, l.quantity])).toEqual([
      ["Fake Burger", null, 37000, 2], ["Fake Fries", "Small", 15000, 1],
    ]);
  });

  it("refuses another business's items and branches, and says when ordering is closed", async () => {
    const s = await shop();
    await expect(getQuote(router, s.site, { ...cart(s), lines: [{ itemId: PIZZA_ITEM, variantId: null, optionIds: [], quantity: 1 }] }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED", fields: { "lines.0": "This item isn't available any more." } });
    const other = await shop();
    await expect(getQuote(router, s.site, { ...cart(s), branchId: other.branchId })).rejects.toMatchObject({ fields: { branchId: "This branch isn't taking orders." } });
    await owner.query("update app.branches set ordering_paused = true where tenant_id = $1", [s.id]);
    expect((await getQuote(router, s.site, cart(s))).ordering).toEqual({ open: false, message: "This branch isn't taking online orders right now." });
  });
});

describe("placing an order", () => {
  it("saves the order with frozen copies, history, a pending cash payment, a tracking code and an event", async () => {
    const s = await shop();
    const placed = await placeOrder(router, s.site, checkout(s, { note: "Ring twice", customer: { name: "Fake Customer", phone: "+92 300 0000000", email: "Fake@Example.test" } }));
    expect(placed).toMatchObject({ orderNumber: 1, status: "placed", fulfillment: "delivery", totalMinor: 94000, currency: "PKR", replayed: false });

    const { rows: [order] } = await owner.query("select * from app.orders where tenant_id = $1 and id = $2", [s.id, placed.orderId]);
    expect(order).toMatchObject({
      branch_id: s.branchId, status: "placed", payment_status: "unpaid", subtotal_minor: "89000", delivery_minor: "5000", tax_minor: "0", total_minor: "94000",
      customer_snapshot: { name: "Fake Customer", phone: "+92 300 0000000", email: "fake@example.test" },
      fulfillment_snapshot: { branchName: "Main", address: "2 Fake Road", note: "Ring twice" },
    });
    const { rows: items } = await owner.query(
      `select i.name_snapshot, i.variant_snapshot, i.unit_price_minor::int as unit, i.quantity, i.line_total_minor::int as total,
              coalesce(json_agg(m.name_snapshot) filter (where m.id is not null), '[]') as options
         from app.order_items i left join app.order_item_modifiers m on m.tenant_id = i.tenant_id and m.order_item_id = i.id
        where i.tenant_id = $1 and i.order_id = $2 group by i.tenant_id, i.id order by i.sort_order`, [s.id, placed.orderId]);
    expect(items).toEqual([
      { name_snapshot: "Fake Burger", variant_snapshot: null, unit: 37000, quantity: 2, total: 74000, options: ["Extra sauce"] },
      { name_snapshot: "Fake Fries", variant_snapshot: "Small", unit: 15000, quantity: 1, total: 15000, options: ["Ketchup"] },
    ]);
    expect((await owner.query("select from_status, to_status, actor_id from app.order_status_history where order_id = $1", [placed.orderId])).rows)
      .toEqual([{ from_status: null, to_status: "placed", actor_id: null }]);
    expect((await owner.query("select method, amount_minor::int as amount, status from app.payments where order_id = $1", [placed.orderId])).rows)
      .toEqual([{ method: "cash", amount: 94000, status: "pending" }]);
    expect((await owner.query("select type, payload, state from app.outbox_events where aggregate_id = $1", [placed.orderId])).rows)
      .toEqual([{ type: "order.placed", payload: { orderId: placed.orderId, branchId: s.branchId, orderNumber: 1 }, state: "pending" }]);
    // Only the code's hash is stored, and nothing stores the code itself.
    const { rows: tokens } = await owner.query("select token_hash from app.order_tracking_tokens where order_id = $1", [placed.orderId]);
    expect(tokens).toEqual([{ token_hash: createHash("sha256").update(placed.trackingToken).digest("hex") }]);
    expect(placed.trackingToken.length).toBeGreaterThanOrEqual(43);
    const { rows: [dump] } = await owner.query(
      "select (select row_to_json(o)::text from app.orders o where id = $1) || (select response::text from app.order_idempotency_keys where order_id = $1) as t", [placed.orderId]);
    expect(dump.t).not.toContain(placed.trackingToken);

    // Later menu changes never touch the order.
    await owner.query("update app.menu_items set name = 'Renamed', base_price_minor = 99999 where tenant_id = $1", [s.id]);
    const again = await owner.query("select total_minor::int as t from app.orders where id = $1", [placed.orderId]);
    expect(again.rows[0].t).toBe(94000);
    expect((await owner.query("select name_snapshot from app.order_items where order_id = $1 order by sort_order", [placed.orderId])).rows[0].name_snapshot).toBe("Fake Burger");
  });

  it("numbers orders per branch, uniquely even when many arrive at once", async () => {
    const s = await shop();
    const placed = await Promise.all(Array.from({ length: 10 }, () => placeOrder(router, s.site, checkout(s))));
    expect(placed.map((p) => p.orderNumber).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const other = await shop();
    expect((await placeOrder(router, other.site, checkout(other))).orderNumber).toBe(1);
  });

  it("a repeated request returns the same order; the same key with another cart is refused", async () => {
    const s = await shop();
    const input = checkout(s);
    const first = await placeOrder(router, s.site, input);
    const again = await placeOrder(router, s.site, input);
    expect(again).toMatchObject({ orderId: first.orderId, orderNumber: first.orderNumber, totalMinor: first.totalMinor, replayed: true });
    expect(again.trackingToken).not.toBe(first.trackingToken);
    await expect(placeOrder(router, s.site, { ...input, note: "Something else" })).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
    expect(await count("orders", s.id)).toBe(1);
  });

  it("identical requests at the same moment place one order", async () => {
    const s = await shop();
    const input = checkout(s);
    const results = await Promise.all(Array.from({ length: 5 }, () => placeOrder(router, s.site, input)));
    expect(new Set(results.map((r) => r.orderId)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await count("orders", s.id)).toBe(1);
  });

  it("a changed price is refused with the new quote and leaves nothing behind; the same key then works", async () => {
    const s = await shop();
    const { quote } = await getQuote(router, s.site, cart(s));
    await owner.query("update app.menu_items set base_price_minor = 36000 where tenant_id = $1 and id = $2", [s.id, s.burger]);
    const input = checkout(s, { quoteSignature: quote.signature });
    const err = await placeOrder(router, s.site, input).catch((e) => e);
    expect(err).toMatchObject({ code: "QUOTE_CHANGED", status: 409 });
    expect(err.quote).toMatchObject({ subtotalMinor: 91000, totalMinor: 96000 });
    for (const table of ["orders", "order_idempotency_keys", "branch_order_counters", "outbox_events"]) expect(await count(table, s.id), table).toBe(0);
    const placed = await placeOrder(router, s.site, { ...input, quoteSignature: err.quote.signature });
    expect(placed).toMatchObject({ orderNumber: 1, totalMinor: 96000 });
  });

  it("refuses orders when the branch or business isn't open", async () => {
    const closed = await shop();
    await owner.query("delete from app.branch_hours where tenant_id = $1", [closed.id]);
    await expect(placeOrder(router, closed.site, checkout(closed))).rejects.toMatchObject({ code: "ORDERING_UNAVAILABLE", message: "This branch is closed right now." });
    const paused = await shop();
    await owner.query("update app.branches set ordering_paused = true where tenant_id = $1", [paused.id]);
    await expect(placeOrder(router, paused.site, checkout(paused))).rejects.toMatchObject({ code: "ORDERING_UNAVAILABLE" });
    const closure = await shop();
    await owner.query(
      "insert into app.branch_closures (tenant_id, branch_id, starts_at, ends_at, created_by) values ($1, $2, now() - interval '1 hour', now() + interval '1 hour', $1)",
      [closure.id, closure.branchId]);
    await expect(placeOrder(router, closure.site, checkout(closure))).rejects.toMatchObject({ code: "ORDERING_UNAVAILABLE" });
    const suspended = await shop();
    await expect(placeOrder(router, { ...suspended.site, status: "suspended" }, checkout(suspended)))
      .rejects.toMatchObject({ code: "ORDERING_UNAVAILABLE", message: "This restaurant isn't taking orders online right now." });
    for (const s of [closed, paused, closure, suspended]) expect(await count("orders", s.id)).toBe(0);
  });

  it("refuses what can't be ordered and explains each field", async () => {
    const s = await shop();
    const refused = (input: unknown, expected: object) => expect(placeOrder(router, s.site, input)).rejects.toMatchObject(expected);
    await refused(checkout(s, { address: "" }), { fields: { address: "Enter the delivery address." } });
    await refused(checkout(s, { customer: { name: " ", phone: "+92 300 0000000" } }), { fields: { "customer.name": "Enter your name." } });
    await refused(checkout(s, { customer: { name: "Fake", phone: "call me" } }), { fields: { "customer.phone": "Enter a phone number like +92 300 1234567." } });
    await refused(checkout(s, { customer: { name: "Fake", phone: "" } }), { fields: { "customer.phone": "Enter your phone number." } });
    await refused(checkout(s, { idempotencyKey: "short" }), { fields: { idempotencyKey: "Refresh the page and try again." } });
    await refused({ ...checkout(s), lines: [{ itemId: s.fries, variantId: s.large, optionIds: [], quantity: 1 }] }, { fields: { "lines.0": "Choose Dip for Fake Fries." } });
    await owner.query("update app.menu_items set available = false where tenant_id = $1 and id = $2", [s.id, s.burger]);
    await refused(checkout(s), { fields: { "lines.0": "This item isn't available any more." } });
    await owner.query("update app.menu_items set available = true where tenant_id = $1", [s.id]);
    await owner.query("update app.categories set published = false where tenant_id = $1", [s.id]);
    await refused(checkout(s), { fields: { "lines.0": "This item isn't available any more." } });
    await owner.query("update app.categories set published = true where tenant_id = $1", [s.id]);
    await owner.query("update app.modifier_options set enabled = false where tenant_id = $1 and id = $2", [s.id, s.extra]);
    await refused(checkout(s), { fields: { "lines.0": "An option you chose for Fake Burger isn't available any more." } });
    await owner.query("update app.modifier_options set enabled = true where tenant_id = $1", [s.id]);
    await owner.query("update app.branches set delivery_enabled = false where tenant_id = $1", [s.id]);
    await refused(checkout(s), { fields: { fulfillment: "Choose pickup." } });
    await owner.query("update app.branches set min_order_minor = 100000 where tenant_id = $1", [s.id]);
    await refused(checkout(s, { fulfillment: "pickup" }), { message: "Your order is below this branch's minimum." });
    expect(await count("orders", s.id)).toBe(0);
    expect(await count("order_idempotency_keys", s.id)).toBe(0);
  });

  it("pickup orders keep no address and charge no delivery fee", async () => {
    const s = await shop();
    const placed = await placeOrder(router, s.site, checkout(s, { fulfillment: "pickup", address: "Ignored" }));
    expect(placed).toMatchObject({ fulfillment: "pickup", totalMinor: 89000 });
    const { rows: [o] } = await owner.query("select delivery_minor::int as d, fulfillment_snapshot from app.orders where id = $1", [placed.orderId]);
    expect(o).toEqual({ d: 0, fulfillment_snapshot: { branchName: "Main", address: null, note: null } });
  });
});

describe("tracking", () => {
  it("finds the order by its code, with items and timeline but no contact details", async () => {
    const s = await shop();
    const placed = await placeOrder(router, s.site, checkout(s));
    const o = await getOrderByTracking(router, s.site, placed.trackingToken);
    expect(o).toMatchObject({
      orderNumber: 1, status: "placed", fulfillment: "delivery", branchName: "Main", currency: "PKR",
      subtotalMinor: 89000, deliveryMinor: 5000, totalMinor: 94000, paymentStatus: "unpaid",
      items: [
        { name: "Fake Burger", variantName: null, options: ["Extra sauce"], quantity: 2, lineTotalMinor: 74000 },
        { name: "Fake Fries", variantName: "Small", options: ["Ketchup"], quantity: 1, lineTotalMinor: 15000 },
      ],
      timeline: [{ status: "placed", at: expect.any(Date) }],
    });
    expect(JSON.stringify(o)).not.toMatch(/Fake Customer|\+92|Fake Road/);
  });

  it("works only on the order's own storefront, and not with a wrong, expired or revoked code", async () => {
    const s = await shop();
    const other = await shop();
    const placed = await placeOrder(router, s.site, checkout(s));
    const notFound = { code: "NOT_FOUND", message: "Order not found. Check the link you were given." };
    await expect(getOrderByTracking(router, other.site, placed.trackingToken)).rejects.toMatchObject(notFound);
    for (const bad of ["", "short", null, 42, `${placed.trackingToken.slice(0, -1)}x`, placed.trackingToken + "a"]) {
      await expect(getOrderByTracking(router, s.site, bad), String(bad)).rejects.toMatchObject(notFound);
    }
    const second = await placeOrder(router, s.site, checkout(s));
    const hash = (t: string) => createHash("sha256").update(t).digest("hex");
    await owner.query("update app.order_tracking_tokens set created_at = now() - interval '31 days', expires_at = now() - interval '1 day' where token_hash = $1", [hash(second.trackingToken)]);
    await expect(getOrderByTracking(router, s.site, second.trackingToken)).rejects.toMatchObject(notFound);
    await owner.query("update app.order_tracking_tokens set revoked_at = now() where token_hash = $1", [hash(placed.trackingToken)]);
    await expect(getOrderByTracking(router, s.site, placed.trackingToken)).rejects.toMatchObject(notFound);
  });
});

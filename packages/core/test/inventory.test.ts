// Inventory stock (ADR-023, slice A) as the runtime roles. Each test builds its own fresh
// business with two branches, so tests running at the same time never share stock.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import {
  createDeploymentRouter, createIngredient, getIngredient, listStock, permissionsFor, recordCount, recordPurchase,
  recordWaste, renameIngredient, setIngredientArchived, type AppError, type TenantContext, type TenantRole,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 2 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 8 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 2 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const DEPLOYMENT = "00000000-0000-4000-c000-000000000001";
const PLATFORM_OWNER = "00000000-0000-4000-d000-000000000001";
const PIZZA_CHEESE = "00000000-0000-4000-9600-0000000000b1"; // Test Pizza's ingredient (fixtures)
const router = createDeploymentRouter({ [DEPLOYMENT]: app });
const deps = { router, platform };
const fails = async (p: Promise<unknown>) => (await p.then(() => { throw new Error("expected a refusal"); }, (e: AppError) => e));

/** An active business with Main and Second branches. */
async function shop() {
  const slug = `inv-${randomUUID().slice(0, 8)}`;
  const { rows: [t] } = await owner.query<{ id: string }>(
    `insert into platform.tenants (name, slug, deployment_id, status, created_by) values ('Stock Test', $1, $2, 'active', $3) returning id`,
    [slug, DEPLOYMENT, PLATFORM_OWNER]);
  const id = t!.id;
  const main = randomUUID();
  const second = randomUUID();
  await owner.query("insert into app.tenants (id) values ($1)", [id]);
  await owner.query("insert into app.business_settings (tenant_id, currency, timezone) values ($1, 'PKR', 'Asia/Karachi')", [id]);
  await owner.query(
    `insert into app.branches (tenant_id, id, name, slug, created_at) values ($1, $2, 'Main', 'main', now() - interval '1 minute'), ($1, $3, 'Second', 'second', now())`,
    [id, main, second]);
  const as = (role: TenantRole, branches: string[] | "all" = "all"): TenantContext => ({
    tenantId: id, slug, name: "Stock Test", tenantStatus: "active", deploymentId: DEPLOYMENT, routingRevision: 1,
    actorId: PLATFORM_OWNER, role, permissions: new Set(permissionsFor(role)), allowedBranchIds: branches,
  });
  return { id, main, second, as };
}

const movements = (tenantId: string, ingredientId: string) =>
  owner.query<{ kind: string; quantity: string; unit_cost: string; value_minor: string; balance_after: string; branch_id: string }>(
    `select kind, quantity::text, unit_cost::text, value_minor::text, balance_after::text, branch_id
       from app.stock_movements where tenant_id = $1 and ingredient_id = $2 order by created_at, id`,
    [tenantId, ingredientId]).then((r) => r.rows);

describe("stock entries", () => {
  it("purchases, waste and a count keep the balance and the average cost", async () => {
    const s = await shop();
    const ctx = s.as("owner");
    const { id: shami } = await createIngredient(router, ctx, { name: "Shami", unit: "piece", kind: "prepared" });

    // 100 for Rs 5,000 (50.00 each), then 50 for Rs 3,000 (60.00 each): average 53.333333.
    let r = await recordPurchase(router, ctx, { ingredientId: shami, branchId: s.main, quantity: 100, unit: "piece", totalMinor: 500000, supplier: "Fake Foods" });
    expect(r).toMatchObject({ quantity: 100, avgUnitCost: 5000 });
    r = await recordPurchase(router, ctx, { ingredientId: shami, branchId: s.main, quantity: 50, unit: "piece", totalMinor: 300000 });
    expect(r.quantity).toBe(150);
    expect(r.avgUnitCost).toBeCloseTo(5333.333333, 6);

    // 3 dropped: valued at the average, rounded to whole paisa.
    r = await recordWaste(router, ctx, { ingredientId: shami, branchId: s.main, quantity: 3, unit: "piece", reason: "dropped", note: "Fell on the floor" });
    expect(r.quantity).toBe(147);

    // Counted 140: 7 missing, recorded as the difference.
    const c = await recordCount(router, ctx, { ingredientId: shami, branchId: s.main, quantity: 140, unit: "piece" });
    expect(c).toMatchObject({ quantity: 140, difference: -7 });

    expect(await movements(s.id, shami)).toEqual([
      expect.objectContaining({ kind: "purchase", quantity: "100.000", unit_cost: "5000.000000", value_minor: "500000", balance_after: "100.000" }),
      expect.objectContaining({ kind: "purchase", quantity: "50.000", unit_cost: "6000.000000", value_minor: "300000", balance_after: "150.000" }),
      expect.objectContaining({ kind: "waste", quantity: "-3.000", unit_cost: "5333.333333", value_minor: "-16000", balance_after: "147.000" }),
      expect.objectContaining({ kind: "count", quantity: "-7.000", unit_cost: "5333.333333", value_minor: "-37333", balance_after: "140.000" }),
    ]);

    const list = await listStock(router, ctx);
    expect(list.branchId).toBe(s.main);
    expect(list.currency).toBe("PKR");
    expect(list.rows).toEqual([expect.objectContaining({ name: "Shami", quantity: 140, valueMinor: 746667 })]);
    expect(list.totalValueMinor).toBe(746667);

    // Stock is per branch: Second has none.
    const second = await listStock(router, ctx, { branchId: s.second });
    expect(second.rows).toEqual([expect.objectContaining({ name: "Shami", quantity: 0, valueMinor: 0, lastMovementAt: null })]);

    const detail = await getIngredient(deps, ctx, shami);
    expect(detail.stock).toEqual({ quantity: 140, avgUnitCost: 5333.333333, valueMinor: 746667 });
    expect(detail.movements.map((m) => m.kind)).toEqual(["count", "waste", "purchase", "purchase"]);
    expect(detail.movements[1]).toMatchObject({ wasteReason: "dropped", note: "Fell on the floor", createdBy: "Staff" });
    expect(detail.movements[3]).toMatchObject({ supplier: "Fake Foods" });
    expect(detail).toMatchObject({ canManage: true, canWaste: true });
  });

  it("kilograms and litres convert to the base unit; units must fit the ingredient", async () => {
    const s = await shop();
    const ctx = s.as("owner");
    const { id: mayo } = await createIngredient(router, ctx, { name: "Mayo", unit: "g", kind: "purchased" });
    const r = await recordPurchase(router, ctx, { ingredientId: mayo, branchId: s.main, quantity: 2.5, unit: "kg", totalMinor: 150000 });
    expect(r).toMatchObject({ quantity: 2500, avgUnitCost: 60 });
    await recordWaste(router, ctx, { ingredientId: mayo, branchId: s.main, quantity: 250, unit: "g", reason: "expired" });
    expect((await listStock(router, ctx)).rows[0]).toMatchObject({ quantity: 2250, valueMinor: 135000 });

    const e = await fails(recordPurchase(router, ctx, { ingredientId: mayo, branchId: s.main, quantity: 1, unit: "l", totalMinor: 100 }));
    expect(e).toMatchObject({ code: "VALIDATION_FAILED", fields: { unit: "Choose a unit that fits this ingredient." } });
  });

  it("stock may go below zero; the next purchase sets the average to its own price", async () => {
    const s = await shop();
    const ctx = s.as("owner");
    const { id } = await createIngredient(router, ctx, { name: "Buns", unit: "piece", kind: "purchased" });
    await recordPurchase(router, ctx, { ingredientId: id, branchId: s.main, quantity: 10, unit: "piece", totalMinor: 20000 });
    const w = await recordWaste(router, ctx, { ingredientId: id, branchId: s.main, quantity: 12, unit: "piece", reason: "spoiled" });
    expect(w.quantity).toBe(-2);
    expect((await listStock(router, ctx)).rows[0]).toMatchObject({ quantity: -2, valueMinor: 0 });
    const p = await recordPurchase(router, ctx, { ingredientId: id, branchId: s.main, quantity: 20, unit: "piece", totalMinor: 50000 });
    expect(p).toMatchObject({ quantity: 18, avgUnitCost: 2500 });
  });

  it("a count that matches is recorded as zero, and a count of zero empties the stock", async () => {
    const s = await shop();
    const ctx = s.as("owner");
    const { id } = await createIngredient(router, ctx, { name: "Cheese", unit: "g", kind: "purchased" });
    await recordPurchase(router, ctx, { ingredientId: id, branchId: s.main, quantity: 1, unit: "kg", totalMinor: 120000 });
    expect(await recordCount(router, ctx, { ingredientId: id, branchId: s.main, quantity: 1000, unit: "g" })).toMatchObject({ difference: 0, quantity: 1000 });
    expect(await recordCount(router, ctx, { ingredientId: id, branchId: s.main, quantity: 0, unit: "g" })).toMatchObject({ difference: -1000, quantity: 0 });
    expect((await movements(s.id, id)).map((m) => [m.kind, m.quantity, m.value_minor])).toEqual([
      ["purchase", "1000.000", "120000"], ["count", "0.000", "0"], ["count", "-1000.000", "-120000"],
    ]);
  });

  it("ten purchases at the same moment all count", async () => {
    const s = await shop();
    const ctx = s.as("owner");
    const { id } = await createIngredient(router, ctx, { name: "Fries", unit: "g", kind: "purchased" });
    await Promise.all(Array.from({ length: 10 }, (_, i) =>
      recordPurchase(router, ctx, { ingredientId: id, branchId: s.main, quantity: 1, unit: "kg", totalMinor: 30000 + i * 1000 })));
    const rows = await movements(s.id, id);
    expect(rows).toHaveLength(10);
    expect(new Set(rows.map((r) => r.balance_after)).size).toBe(10);
    const list = await listStock(router, ctx);
    expect(list.rows[0]!.quantity).toBe(10000);
    // Total paid 345,000 for 10 kg: 34.5 per gram.
    expect(list.rows[0]!.avgUnitCost).toBeCloseTo(34.5, 4);
    expect(list.rows[0]!.valueMinor).toBe(345000);
  });
});

describe("checks", () => {
  it("refuses bad amounts, reasons and text", async () => {
    const s = await shop();
    const ctx = s.as("owner");
    const { id } = await createIngredient(router, ctx, { name: "Oil", unit: "ml", kind: "purchased" });
    const base = { ingredientId: id, branchId: s.main, unit: "l" };
    expect(await fails(recordPurchase(router, ctx, { ...base, quantity: 0, totalMinor: 100 })))
      .toMatchObject({ fields: { quantity: "Enter an amount above zero." } });
    expect(await fails(recordPurchase(router, ctx, { ...base, quantity: Number.NaN, totalMinor: 100 })))
      .toMatchObject({ fields: { quantity: "Enter an amount above zero." } });
    expect(await fails(recordPurchase(router, ctx, { ...base, quantity: 1, totalMinor: -1 })))
      .toMatchObject({ fields: { totalMinor: "Enter what you paid." } });
    expect(await fails(recordPurchase(router, ctx, { ...base, quantity: 1, totalMinor: 100, supplier: "x".repeat(121) })))
      .toMatchObject({ fields: { supplier: "Use at most 120 characters." } });
    expect(await fails(recordPurchase(router, ctx, { ...base, quantity: 2_000_000, totalMinor: 100 })))
      .toMatchObject({ fields: { quantity: "That amount is too large." } });
    expect(await fails(recordWaste(router, ctx, { ...base, quantity: 1, reason: "stolen" })))
      .toMatchObject({ fields: { reason: "Choose a reason." } });
    expect(await fails(recordWaste(router, ctx, { ...base, quantity: 1, reason: "other", note: "x".repeat(301) })))
      .toMatchObject({ fields: { note: "Use at most 300 characters." } });
    // Past the database's limits: a friendly message, nothing saved.
    await recordPurchase(router, ctx, { ...base, quantity: 900_000, totalMinor: 100 });
    expect(await fails(recordPurchase(router, ctx, { ...base, quantity: 900_000, totalMinor: 100 })))
      .toMatchObject({ code: "VALIDATION_FAILED", fields: { quantity: expect.stringContaining("past the limit") } });
    expect(await movements(s.id, id)).toHaveLength(1);
  });

  it("names are unique among live ingredients; archived ones take no entries until restored", async () => {
    const s = await shop();
    const ctx = s.as("owner");
    const { id } = await createIngredient(router, ctx, { name: "Garlic Sauce", unit: "g", kind: "prepared" });
    expect(await fails(createIngredient(router, ctx, { name: " garlic sauce ", unit: "g", kind: "prepared" })))
      .toMatchObject({ fields: { name: "An ingredient with this name already exists." } });
    expect(await fails(createIngredient(router, ctx, { name: "Salt", unit: "kg", kind: "purchased" })))
      .toMatchObject({ fields: { unit: "Choose how it's measured." } });
    const { id: other } = await createIngredient(router, ctx, { name: "Chilli Sauce", unit: "g", kind: "prepared" });
    expect(await fails(renameIngredient(router, ctx, other, { name: "Garlic sauce" })))
      .toMatchObject({ fields: { name: "An ingredient with this name already exists." } });

    await setIngredientArchived(router, ctx, id, true);
    expect(await fails(recordPurchase(router, ctx, { ingredientId: id, branchId: s.main, quantity: 1, unit: "g", totalMinor: 1 })))
      .toMatchObject({ fields: { form: expect.stringContaining("archived") } });
    expect((await listStock(router, ctx)).rows.map((r) => r.name)).toEqual(["Chilli Sauce"]);
    expect((await listStock(router, ctx, { archived: true })).rows.map((r) => r.name)).toEqual(["Garlic Sauce"]);

    // The name is free while archived; restoring then needs a rename first.
    await createIngredient(router, ctx, { name: "Garlic Sauce", unit: "g", kind: "prepared" });
    expect(await fails(setIngredientArchived(router, ctx, id, false))).toMatchObject({ fields: { form: expect.stringContaining("Rename") } });
    await renameIngredient(router, ctx, id, { name: "Old Garlic Sauce" });
    await setIngredientArchived(router, ctx, id, false);
    await recordPurchase(router, ctx, { ingredientId: id, branchId: s.main, quantity: 1, unit: "kg", totalMinor: 1000 });
  });
});

describe("who may do what", () => {
  it("cashiers see nothing; the kitchen sees stock and records waste only", async () => {
    const s = await shop();
    const { id } = await createIngredient(router, s.as("owner"), { name: "Eggs", unit: "piece", kind: "purchased" });
    const entry = { ingredientId: id, branchId: s.main, quantity: 2, unit: "piece" };

    const cashier = s.as("cashier");
    expect(await fails(listStock(router, cashier))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fails(getIngredient(deps, cashier, id))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fails(recordWaste(router, cashier, { ...entry, reason: "dropped" }))).toMatchObject({ code: "FORBIDDEN" });

    const kitchen = s.as("kitchen");
    expect((await listStock(router, kitchen)).canManage).toBe(false);
    expect(await getIngredient(deps, kitchen, id)).toMatchObject({ canManage: false, canWaste: true });
    await recordWaste(router, kitchen, { ...entry, reason: "burnt" });
    expect(await fails(recordPurchase(router, kitchen, { ...entry, totalMinor: 100 }))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fails(recordCount(router, kitchen, entry))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fails(createIngredient(router, kitchen, { name: "X", unit: "g", kind: "purchased" }))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fails(renameIngredient(router, kitchen, id, { name: "X" }))).toMatchObject({ code: "FORBIDDEN" });
    expect(await fails(setIngredientArchived(router, kitchen, id, true))).toMatchObject({ code: "FORBIDDEN" });

    await recordPurchase(router, s.as("inventory_manager"), { ...entry, totalMinor: 100 });
    await recordCount(router, s.as("admin"), entry);
  });

  it("a branch manager works only in their branches", async () => {
    const s = await shop();
    const { id } = await createIngredient(router, s.as("owner"), { name: "Lettuce", unit: "g", kind: "purchased" });
    const manager = s.as("branch_manager", [s.second]);
    const list = await listStock(router, manager);
    expect(list.branches.map((b) => b.name)).toEqual(["Second"]);
    expect(list.branchId).toBe(s.second);
    expect(await fails(listStock(router, manager, { branchId: s.main }))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fails(getIngredient(deps, manager, id, { branchId: s.main }))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fails(recordPurchase(router, manager, { ingredientId: id, branchId: s.main, quantity: 1, unit: "kg", totalMinor: 1 })))
      .toMatchObject({ code: "NOT_FOUND" });
    await recordPurchase(router, manager, { ingredientId: id, branchId: s.second, quantity: 1, unit: "kg", totalMinor: 40000 });
    expect((await getIngredient(deps, manager, id)).stock.quantity).toBe(1000);
  });

  it("another business's ingredients and branches are not found", async () => {
    const s = await shop();
    const other = await shop();
    const ctx = s.as("owner");
    const { id } = await createIngredient(router, ctx, { name: "Tomato", unit: "g", kind: "purchased" });
    expect(await fails(getIngredient(deps, ctx, PIZZA_CHEESE))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fails(getIngredient(deps, ctx, "not-a-uuid"))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fails(recordPurchase(router, ctx, { ingredientId: PIZZA_CHEESE, branchId: s.main, quantity: 1, unit: "g", totalMinor: 1 })))
      .toMatchObject({ code: "NOT_FOUND" });
    expect(await fails(recordPurchase(router, ctx, { ingredientId: id, branchId: other.main, quantity: 1, unit: "g", totalMinor: 1 })))
      .toMatchObject({ code: "NOT_FOUND" });
    expect(await fails(renameIngredient(router, ctx, PIZZA_CHEESE, { name: "Mine" }))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fails(setIngredientArchived(router, ctx, PIZZA_CHEESE, true))).toMatchObject({ code: "NOT_FOUND" });
    expect(await fails(listStock(router, ctx, { branchId: other.main }))).toMatchObject({ code: "NOT_FOUND" });
  });
});

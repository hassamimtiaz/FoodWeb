// Branch settings, weekly hours and closures (spec 9.2, 11.2; M3 BR-001) as the runtime roles.
// Writes go to Test Cafe's branch and to Test Grill's Riverside branch (the branch manager's
// only branch).
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addClosure, createDeploymentRouter, getBranch, listBranches, removeClosure, requireTenantAccess, resolvePrincipal,
  saveBranchHours, updateBranch, type BranchSettingsInput, type TenantContext,
} from "../src";
import { addDays, localTime, type Slot } from "../src/branches/schedule";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 2 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 4 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 1 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const ISSUER = "http://127.0.0.1:54321/auth/v1";
const router = createDeploymentRouter({ "00000000-0000-4000-c000-000000000001": app });
const CAFE = "00000000-0000-4000-a000-00000000000c";
const GRILL = "00000000-0000-4000-a000-00000000000a";
const CAFE_MAIN = "00000000-0000-4000-e000-0000000000c1";
const GRILL_MAIN = "00000000-0000-4000-e000-0000000000a1";
const GRILL_RIVERSIDE = "00000000-0000-4000-e000-0000000000a2";
const PIZZA_BRANCH = "00000000-0000-4000-e000-0000000000b1";

let cafe: TenantContext;
let manager: TenantContext; // Test Grill branch manager, Riverside only
let admin: TenantContext; // Test Grill admin: no branch.manage
let cashier: TenantContext;
beforeAll(async () => {
  const sign = (n: string, email: string) =>
    resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
  cafe = await requireTenantAccess(platform, await sign("10", "owner.cafe@example.test"), CAFE);
  manager = await requireTenantAccess(platform, await sign("05", "manager.grill@example.test"), GRILL);
  admin = await requireTenantAccess(platform, await sign("04", "multi@example.test"), GRILL);
  cashier = await requireTenantAccess(platform, await sign("06", "cashier.grill@example.test"), GRILL);
});

const settings = (over: Partial<BranchSettingsInput> = {}): BranchSettingsInput => ({
  name: "Main", address: "1 Fake Street", pickupEnabled: true, deliveryEnabled: true, minOrderMinor: 50000,
  deliveryFeeMinor: 15000, orderingPaused: false, ...over,
});
const fields = (p: Promise<unknown>) => p.then(() => ({}), (e) => e.fields ?? { code: e.code, message: e.message });
const today = () => localTime(new Date(), "Asia/Karachi").date;

describe("branch settings", () => {
  it("a new business's branch takes pickup only, has no hours and isn't paused", async () => {
    expect(await listBranches(router, cafe)).toEqual([expect.objectContaining({
      id: CAFE_MAIN, name: "Main", address: null, pickupEnabled: true, deliveryEnabled: false, minOrderMinor: 0,
      deliveryFeeMinor: 0, orderingPaused: false, hours: [], closures: [],
    })]);
  });

  it("saves name, address, methods, fees and the ordering pause", async () => {
    await updateBranch(router, cafe, CAFE_MAIN, settings({ name: "  Cafe Main  ", orderingPaused: true }));
    expect(await getBranch(router, cafe, CAFE_MAIN)).toMatchObject({
      name: "Cafe Main", address: "1 Fake Street", deliveryEnabled: true, minOrderMinor: 50000, deliveryFeeMinor: 15000, orderingPaused: true,
    });
    await updateBranch(router, cafe, CAFE_MAIN, settings({ address: "" }));
    expect((await getBranch(router, cafe, CAFE_MAIN)).address).toBeNull();
  });

  it("refuses a branch with no way to order, negative amounts and an empty name", async () => {
    expect(await fields(updateBranch(router, cafe, CAFE_MAIN, settings({
      name: " ", deliveryFeeMinor: -1, minOrderMinor: Number.NaN,
    })))).toEqual({
      name: "Enter a name.",
      deliveryFeeMinor: "Enter an amount of zero or more.",
      minOrderMinor: "Enter an amount of zero or more.",
    });
    // Checked once the fields themselves are valid.
    expect(await fields(updateBranch(router, cafe, CAFE_MAIN, settings({ pickupEnabled: false, deliveryEnabled: false })))).toEqual({
      pickupEnabled: "Turn on pickup, delivery or both.",
    });
  });
});

describe("weekly hours", () => {
  const week: Slot[] = [
    { weekday: 5, opens: "18:00", closes: "02:00" },
    { weekday: 1, opens: "12:00", closes: "15:00" },
    { weekday: 1, opens: "18:00", closes: "23:00" },
  ];

  it("replaces the whole week and reads it back in order", async () => {
    await saveBranchHours(router, cafe, CAFE_MAIN, week);
    expect((await getBranch(router, cafe, CAFE_MAIN)).hours).toEqual([week[1], week[2], week[0]]);
    const { rows } = await owner.query(
      "select weekday, closes_next_day from app.branch_hours where branch_id = $1 order by weekday, opens_at", [CAFE_MAIN]);
    expect(rows.map((r) => r.closes_next_day)).toEqual([false, false, true]);

    await saveBranchHours(router, cafe, CAFE_MAIN, [week[0]!]);
    expect((await getBranch(router, cafe, CAFE_MAIN)).hours).toEqual([week[0]]);
    await saveBranchHours(router, cafe, CAFE_MAIN, []); // closed all week
    expect((await getBranch(router, cafe, CAFE_MAIN)).hours).toEqual([]);
  });

  it("refuses overlaps and bad times without changing the saved week", async () => {
    await saveBranchHours(router, cafe, CAFE_MAIN, week);
    expect(await fields(saveBranchHours(router, cafe, CAFE_MAIN, [
      { weekday: 5, opens: "18:00", closes: "03:00" },
      { weekday: 6, opens: "02:00", closes: "04:00" },
      { weekday: 2, opens: "25:00", closes: "10:00" },
    ]))).toEqual({
      "days.6": "Friday's late opening runs into Saturday's first opening.",
      "days.2.0.opens": "Enter a time like 09:30.",
    });
    expect((await getBranch(router, cafe, CAFE_MAIN)).hours).toHaveLength(3);
  });

  it("two saves at once: one week wins whole, never a mix", async () => {
    const a: Slot[] = [{ weekday: 2, opens: "09:00", closes: "17:00" }];
    const b: Slot[] = [{ weekday: 3, opens: "10:00", closes: "20:00" }, { weekday: 4, opens: "10:00", closes: "20:00" }];
    await Promise.all([saveBranchHours(router, cafe, CAFE_MAIN, a), saveBranchHours(router, cafe, CAFE_MAIN, b)]);
    const hours = (await getBranch(router, cafe, CAFE_MAIN)).hours;
    expect([JSON.stringify(a), JSON.stringify(b)]).toContain(JSON.stringify(hours));
  });
});

describe("closures", () => {
  it("closes whole local days in the business's time zone, and can be cancelled", async () => {
    const from = addDays(today(), 30);
    const to = addDays(from, 1);
    const closure = await addClosure(router, cafe, CAFE_MAIN, { from, to, reason: "Eid" });
    // Midnight in Karachi (UTC+5) is 19:00 UTC the day before.
    expect(closure.startsAt.toISOString()).toBe(`${addDays(from, -1)}T19:00:00.000Z`);
    expect(closure.endsAt.toISOString()).toBe(`${to}T19:00:00.000Z`);
    expect((await getBranch(router, cafe, CAFE_MAIN)).closures).toEqual([closure]);

    expect(await fields(addClosure(router, cafe, CAFE_MAIN, { from: to, to: addDays(to, 2), reason: "" }))).toEqual({
      from: "These days overlap another closure.",
    });
    await removeClosure(router, cafe, CAFE_MAIN, closure.id);
    expect((await getBranch(router, cafe, CAFE_MAIN)).closures).toEqual([]);
    await expect(removeClosure(router, cafe, CAFE_MAIN, closure.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("refuses past days, reversed or impossible dates and closures over a year", async () => {
    expect(await fields(addClosure(router, cafe, CAFE_MAIN, { from: addDays(today(), -1), to: "", reason: "" }))).toEqual({
      from: "Pick today or a later day.",
    });
    expect(await fields(addClosure(router, cafe, CAFE_MAIN, { from: addDays(today(), 5), to: addDays(today(), 4), reason: "" }))).toEqual({
      to: "The last day can't be before the first.",
    });
    expect(await fields(addClosure(router, cafe, CAFE_MAIN, { from: "2027-02-30", to: "nope", reason: "x".repeat(101) }))).toEqual({
      from: "Pick the first closed day.", to: "Pick the last closed day.", reason: "Use at most 100 characters.",
    });
    expect(await fields(addClosure(router, cafe, CAFE_MAIN, { from: today(), to: addDays(today(), 400), reason: "" }))).toEqual({
      to: "A closure can last at most a year.",
    });
  });
});

describe("who can manage branches", () => {
  it("a branch manager sees and changes only their own branch", async () => {
    expect((await listBranches(router, manager)).map((b) => b.id)).toEqual([GRILL_RIVERSIDE]);
    await saveBranchHours(router, manager, GRILL_RIVERSIDE, [{ weekday: 1, opens: "10:00", closes: "18:00" }]);
    await updateBranch(router, manager, GRILL_RIVERSIDE, settings({ name: "Riverside" }));
    // The other branch is "not found", not "forbidden".
    await expect(getBranch(router, manager, GRILL_MAIN)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(updateBranch(router, manager, GRILL_MAIN, settings())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(saveBranchHours(router, manager, GRILL_MAIN, [])).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(addClosure(router, manager, GRILL_MAIN, { from: today(), to: today(), reason: "" })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("admins and cashiers can't manage branches", async () => {
    for (const ctx of [admin, cashier]) {
      await expect(listBranches(router, ctx)).rejects.toMatchObject({ code: "FORBIDDEN" });
      await expect(saveBranchHours(router, ctx, GRILL_MAIN, [])).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

  it("another business's branch is not found", async () => {
    await expect(getBranch(router, cafe, PIZZA_BRANCH)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(saveBranchHours(router, cafe, PIZZA_BRANCH, [])).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(getBranch(router, cafe, "not-a-uuid")).rejects.toMatchObject({ code: "NOT_FOUND" });
    // Test Pizza's hours are untouched.
    const { rows } = await owner.query("select count(*)::int as n from app.branch_hours where branch_id = $1", [PIZZA_BRANCH]);
    expect(rows[0].n).toBe(2);
  });
});

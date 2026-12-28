// Option groups (spec 9.2, 11.1; M3 CAT-001) through the core services, as the runtime roles.
// Writes go to the fixture Test Cafe only, never Test Grill or Test Pizza, whose menus other
// suites read at the same time. Group names carry a random suffix: the catalog suite also
// writes to Test Cafe, and names are unique per business.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  archiveModifierGroup, createCategory, createDeploymentRouter, getAdminMenu, getMenuItem, getModifierGroup,
  listModifierGroups, requireTenantAccess, resolvePrincipal, saveMenuItem, saveModifierGroup,
  type MenuItemInput, type ModifierGroupInput, type TenantContext,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 2 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 4 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 1 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const ISSUER = "http://127.0.0.1:54321/auth/v1";
const SHARED_POOL = "00000000-0000-4000-c000-000000000001";
const router = createDeploymentRouter({ [SHARED_POOL]: app });
const CAFE = "00000000-0000-4000-a000-00000000000c";
const GRILL = "00000000-0000-4000-a000-00000000000a";
const PIZZA_GROUP = "00000000-0000-4000-9200-0000000000b1";

let cafe: TenantContext;
let cashier: TenantContext; // Test Grill's cashier: menu.read only
let category: string;
beforeAll(async () => {
  const sign = (n: string, email: string) =>
    resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
  cafe = await requireTenantAccess(platform, await sign("10", "owner.cafe@example.test"), CAFE);
  cashier = await requireTenantAccess(platform, await sign("06", "cashier.grill@example.test"), GRILL);
  ({ id: category } = await createCategory(router, cafe, { name: "Option Tests", published: true }));
});

const tag = () => randomUUID().slice(0, 6);
const group = (overrides: Partial<ModifierGroupInput> = {}): ModifierGroupInput => ({
  name: `Dips ${tag()}`, minSelections: 0, maxSelections: 2,
  options: [
    { name: "Garlic", priceDeltaMinor: 5000, enabled: true },
    { name: "Chilli", priceDeltaMinor: 5000, enabled: true },
    { name: "Mint", priceDeltaMinor: 0, enabled: false },
  ],
  ...overrides,
});
const item = (modifierGroupIds: string[], overrides: Partial<MenuItemInput> = {}): MenuItemInput => ({
  categoryId: category, name: `Fries ${tag()}`, description: "", basePriceMinor: 25000, published: true, available: true,
  variants: [], modifierGroupIds, imageAssetId: null, ...overrides,
});
const fieldsOf = (p: Promise<unknown>) => p.then(() => null, (e) => e.fields ?? e.code);

describe("option groups", () => {
  it("creates a group with options in order, and reads it back", async () => {
    const input = group();
    const { id } = await saveModifierGroup(router, cafe, null, input);
    const saved = await getModifierGroup(router, cafe, id);
    expect(saved).toMatchObject({ name: input.name, minSelections: 0, maxSelections: 2, itemCount: 0 });
    expect(saved.options.map((o) => [o.name, o.priceDeltaMinor, o.enabled])).toEqual([
      ["Garlic", 5000, true], ["Chilli", 5000, true], ["Mint", 0, false],
    ]);
    expect((await listModifierGroups(router, cafe)).some((g) => g.id === id)).toBe(true);
  });

  it("updates options: edits, swaps names, removes (archived) and adds", async () => {
    const { id } = await saveModifierGroup(router, cafe, null, group());
    const [garlic, chilli, mint] = (await getModifierGroup(router, cafe, id)).options;
    await saveModifierGroup(router, cafe, id, group({
      name: "Sauces " + tag(), minSelections: 1, maxSelections: 1,
      options: [
        { id: chilli!.id, name: "Garlic", priceDeltaMinor: 0, enabled: true },
        { id: garlic!.id, name: "Chilli", priceDeltaMinor: 7500, enabled: true },
        { name: "BBQ", priceDeltaMinor: 6000, enabled: true },
      ],
    }));
    const saved = await getModifierGroup(router, cafe, id);
    expect(saved).toMatchObject({ minSelections: 1, maxSelections: 1 });
    expect(saved.options.map((o) => [o.id, o.name, o.priceDeltaMinor])).toEqual([
      [chilli!.id, "Garlic", 0], [garlic!.id, "Chilli", 7500], [expect.any(String), "BBQ", 6000],
    ]);
    const { rows } = await owner.query("select archived_at from app.modifier_options where id = $1", [mint!.id]);
    expect(rows[0].archived_at).toBeInstanceOf(Date);
  });

  it("validates names, prices and the selection rule", async () => {
    expect(await fieldsOf(saveModifierGroup(router, cafe, null, group({
      name: " ",
      options: [
        { name: "Garlic", priceDeltaMinor: -1, enabled: true },
        { name: "garlic", priceDeltaMinor: -5, enabled: true },
      ],
    })))).toEqual({
      name: "Enter a name.",
      "options.0.price": "Enter an extra price of zero or more.",
      "options.1.price": "Enter an extra price of zero or more.",
      "options.1.name": "Each option needs a different name.",
    });
    // A price the form couldn't read (NaN) gets the same message.
    expect(await fieldsOf(saveModifierGroup(router, cafe, null, group({
      options: [{ name: "Garlic", priceDeltaMinor: Number.NaN, enabled: true }],
    })))).toEqual({ "options.0.price": "Enter an extra price of zero or more." });
    expect(await fieldsOf(saveModifierGroup(router, cafe, null, group({ minSelections: 3, maxSelections: 2 }))))
      .toEqual({ maxSelections: "Must be at least the minimum." });
    // Mint isn't offered, so only two options can be picked.
    expect(await fieldsOf(saveModifierGroup(router, cafe, null, group({ minSelections: 3, maxSelections: 3 }))))
      .toEqual({ minSelections: "Customers must pick 3, but only 2 options are offered." });
    expect(await fieldsOf(saveModifierGroup(router, cafe, null, group({ maxSelections: 0 }))))
      .toEqual({ maxSelections: "Enter a number from 1 to 50." });
    expect(await fieldsOf(saveModifierGroup(router, cafe, null, group({ options: [] }))))
      .toEqual({ options: "Add at least one option." });
  });

  it("refuses a second live group with the same name, case aside", async () => {
    const input = group();
    await saveModifierGroup(router, cafe, null, input);
    expect(await fieldsOf(saveModifierGroup(router, cafe, null, { ...input, name: input.name.toUpperCase() })))
      .toEqual({ name: "You already have an option group with this name." });
  });
});

describe("items with option groups", () => {
  it("links groups to an item in order, shows them on the menu, and changes the order", async () => {
    const dips = await saveModifierGroup(router, cafe, null, group());
    const extras = await saveModifierGroup(router, cafe, null, group({ name: `Extras ${tag()}` }));
    const { id } = await saveMenuItem(router, cafe, null, item([extras.id, dips.id]));

    const linked = await getMenuItem(router, cafe, id);
    expect(linked.modifierGroups.map((g) => g.id)).toEqual([extras.id, dips.id]);
    const onMenu = (await getAdminMenu(router, cafe)).flatMap((c) => c.items).find((i) => i.id === id)!;
    expect(onMenu.modifierGroups.map((g) => g.id)).toEqual([extras.id, dips.id]);
    expect((await getModifierGroup(router, cafe, dips.id)).itemCount).toBe(1);

    await saveMenuItem(router, cafe, id, item([dips.id, extras.id], { name: linked.name }));
    expect((await getMenuItem(router, cafe, id)).modifierGroups.map((g) => g.id)).toEqual([dips.id, extras.id]);
    await saveMenuItem(router, cafe, id, item([extras.id], { name: linked.name }));
    expect((await getMenuItem(router, cafe, id)).modifierGroups.map((g) => g.id)).toEqual([extras.id]);
    expect((await getModifierGroup(router, cafe, dips.id)).itemCount).toBe(0);
  });

  it("refuses another business's group, a repeated group and an unknown id", async () => {
    expect(await fieldsOf(saveMenuItem(router, cafe, null, item([PIZZA_GROUP]))))
      .toEqual({ modifierGroupIds: "An option group was removed elsewhere. Reload the page and try again." });
    const { id } = await saveModifierGroup(router, cafe, null, group());
    expect(await fieldsOf(saveMenuItem(router, cafe, null, item([id, id]))))
      .toEqual({ modifierGroupIds: "Each option group can be added once." });
    expect(await fieldsOf(saveMenuItem(router, cafe, null, item(["nope"]))))
      .toEqual({ "modifierGroupIds.0": "Choose an option group." });
  });

  it("archiving a group takes it off items, hides it, and frees its name", async () => {
    const input = group();
    const { id: groupId } = await saveModifierGroup(router, cafe, null, input);
    const { id: itemId } = await saveMenuItem(router, cafe, null, item([groupId]));

    await archiveModifierGroup(router, cafe, groupId);
    expect((await getMenuItem(router, cafe, itemId)).modifierGroups).toEqual([]);
    expect((await listModifierGroups(router, cafe)).some((g) => g.id === groupId)).toBe(false);
    await expect(getModifierGroup(router, cafe, groupId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(archiveModifierGroup(router, cafe, groupId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(saveMenuItem(router, cafe, itemId, item([groupId]))).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    // The name can be used again.
    await expect(saveModifierGroup(router, cafe, null, input)).resolves.toMatchObject({ id: expect.any(String) });
  });
});

describe("access", () => {
  it("staff without menu.manage can read groups but not change them", async () => {
    expect((await listModifierGroups(router, cashier))).toEqual([]); // Test Grill has none
    await expect(saveModifierGroup(router, cashier, null, group())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(archiveModifierGroup(router, cashier, PIZZA_GROUP)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("another business's group is not found and stays unchanged", async () => {
    await expect(getModifierGroup(router, cafe, PIZZA_GROUP)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(saveModifierGroup(router, cafe, PIZZA_GROUP, group())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(archiveModifierGroup(router, cafe, PIZZA_GROUP)).rejects.toMatchObject({ code: "NOT_FOUND" });
    const { rows } = await owner.query(
      `select g.name, g.archived_at, (select count(*)::int from app.item_modifier_groups where group_id = g.id) as links,
              (select count(*)::int from app.modifier_options where group_id = g.id and archived_at is null) as options
         from app.modifier_groups g where id = $1`,
      [PIZZA_GROUP],
    );
    expect(rows[0]).toEqual({ name: "Toppings", archived_at: null, links: 1, options: 2 });
  });
});

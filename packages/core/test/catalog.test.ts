// Menu management (spec 11.1, 12.3; M3 CAT-001) through the core services, as the runtime
// roles. Writes go to the fixture Test Cafe only (empty menu at the start), never Test Grill
// or Test Pizza, whose menus other suites read at the same time.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  archiveCategory, archiveMenuItem, createCategory, createDeploymentRouter, getAdminMenu, getMenuItem,
  listCategoryOptions, moveCategory, moveMenuItem, permissionsFor, requireTenantAccess, resolvePrincipal,
  saveMenuItem, setItemAvailability, updateCategory, type MenuItemInput, type TenantContext,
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
const GRILL_CATEGORY = "00000000-0000-4000-f000-0000000000a1";
const GRILL_ITEM = "00000000-0000-4000-9000-0000000000a1";

let cafe: TenantContext; // Test Cafe's owner
let cashier: TenantContext; // Test Grill's cashier: menu.read only
beforeAll(async () => {
  const sign = (n: string, email: string) =>
    resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
  cafe = await requireTenantAccess(platform, await sign("10", "owner.cafe@example.test"), CAFE);
  cashier = await requireTenantAccess(platform, await sign("06", "cashier.grill@example.test"), GRILL);
});

const item = (categoryId: string, overrides: Partial<MenuItemInput> = {}): MenuItemInput => ({
  categoryId, name: "Fries", description: "", basePriceMinor: 25000, published: true, available: true, variants: [],
  modifierGroupIds: [], imageAssetId: null, ...overrides,
});
const slugOf = async (table: string, id: string) =>
  (await owner.query(`select slug from app.${table} where id = $1`, [id])).rows[0].slug;
const fieldsOf = (p: Promise<unknown>) => p.then(() => null, (e) => ({ code: e.code, fields: e.fields }));

describe("building a menu", () => {
  it("creates a category and an item with sizes, in order", async () => {
    const { id: sides } = await createCategory(router, cafe, { name: "  Sides  ", published: true });
    const { id: fries } = await saveMenuItem(router, cafe, null, item(sides, {
      description: "  Crispy  ",
      variants: [
        { name: "Small", priceDeltaMinor: 0, enabled: true },
        { name: "Medium", priceDeltaMinor: 10000, enabled: true },
        { name: "Large", priceDeltaMinor: 20000, enabled: false },
      ],
    }));

    const menu = await getAdminMenu(router, cafe);
    const category = menu.find((c) => c.id === sides)!;
    expect(category).toMatchObject({ name: "Sides", slug: "sides", published: true });
    expect(category.items).toEqual([expect.objectContaining({
      id: fries, name: "Fries", description: "Crispy", basePriceMinor: 25000, published: true, available: true,
    })]);
    expect(category.items[0]!.variants.map((v) => [v.name, v.priceDeltaMinor, v.enabled])).toEqual([
      ["Small", 0, true], ["Medium", 10000, true], ["Large", 20000, false],
    ]);
    expect(await slugOf("menu_items", fries)).toBe("fries");
  });

  it("gives repeated names the next free web address", async () => {
    const { id: a } = await createCategory(router, cafe, { name: "Dips", published: false });
    const { id: b } = await createCategory(router, cafe, { name: "Dips", published: false });
    expect([await slugOf("categories", a), await slugOf("categories", b)]).toEqual(["dips", "dips-2"]);

    // Two people adding the same item at the same moment both succeed, with different addresses.
    const [x, y] = await Promise.all([
      saveMenuItem(router, cafe, null, item(a, { name: "Garlic Dip" })),
      saveMenuItem(router, cafe, null, item(a, { name: "Garlic Dip" })),
    ]);
    expect([await slugOf("menu_items", x.id), await slugOf("menu_items", y.id)].sort()).toEqual(["garlic-dip", "garlic-dip-2"]);
  });

  it("updates an item: edits, swaps, removes and adds sizes; removed sizes are archived", async () => {
    const { id: cat } = await createCategory(router, cafe, { name: "Strips", published: true });
    const { id } = await saveMenuItem(router, cafe, null, item(cat, {
      name: "Chicken Strips",
      variants: [
        { name: "1 pc", priceDeltaMinor: 0, enabled: true },
        { name: "3 pc", priceDeltaMinor: 30000, enabled: true },
        { name: "5 pc", priceDeltaMinor: 50000, enabled: true },
      ],
    }));
    const [one, three, five] = (await getMenuItem(router, cafe, id)).variants;

    await saveMenuItem(router, cafe, id, item(cat, {
      name: "Strips", basePriceMinor: 20000, published: false,
      variants: [
        // Swapped names in one save must not trip the one-name-per-item rule.
        { id: three!.id, name: "1 pc", priceDeltaMinor: 0, enabled: true },
        { id: one!.id, name: "3 pc", priceDeltaMinor: 25000, enabled: false },
        { name: "10 pc", priceDeltaMinor: 90000, enabled: true },
      ],
    }));

    const saved = await getMenuItem(router, cafe, id);
    expect(saved).toMatchObject({ name: "Strips", basePriceMinor: 20000, published: false, description: null });
    expect(saved.variants.map((v) => [v.id, v.name, v.priceDeltaMinor, v.enabled])).toEqual([
      [three!.id, "1 pc", 0, true], [one!.id, "3 pc", 25000, false], [expect.any(String), "10 pc", 90000, true],
    ]);
    const { rows } = await owner.query("select archived_at from app.item_variants where id = $1", [five!.id]);
    expect(rows[0].archived_at).toBeInstanceOf(Date); // kept, not deleted
  });

  it("moves an item to another category, at the end of it", async () => {
    const { id: from } = await createCategory(router, cafe, { name: "Move From", published: true });
    const { id: to } = await createCategory(router, cafe, { name: "Move To", published: true });
    await saveMenuItem(router, cafe, null, item(to, { name: "Already There" }));
    const { id } = await saveMenuItem(router, cafe, null, item(from, { name: "Mover" }));
    await saveMenuItem(router, cafe, id, item(to, { name: "Mover" }));
    const menu = await getAdminMenu(router, cafe);
    expect(menu.find((c) => c.id === from)!.items).toEqual([]);
    expect(menu.find((c) => c.id === to)!.items.map((i) => i.name)).toEqual(["Already There", "Mover"]);
  });
});

describe("validation", () => {
  let cat: string;
  beforeAll(async () => ({ id: cat } = await createCategory(router, cafe, { name: "Validation", published: false })));

  it("rejects bad item fields with a message per field", async () => {
    expect(await fieldsOf(saveMenuItem(router, cafe, null, item(cat, {
      name: "  ", basePriceMinor: -1, description: "x".repeat(501),
      variants: [
        { name: "Small", priceDeltaMinor: 0, enabled: true },
        { name: "small", priceDeltaMinor: 0, enabled: true },
      ],
    })))).toEqual({
      code: "VALIDATION_FAILED",
      fields: {
        name: "Enter a name.",
        basePrice: "Enter a price of zero or more.",
        description: "Use at most 500 characters.",
        "variants.1.name": "Each size needs a different name.",
      },
    });
  });

  it("refuses a size that would cost less than zero, and too many sizes", async () => {
    expect((await fieldsOf(saveMenuItem(router, cafe, null, item(cat, {
      basePriceMinor: 10000,
      variants: [{ name: "Kids", priceDeltaMinor: -5000, enabled: true }, { name: "Tiny", priceDeltaMinor: -10001, enabled: true }],
    }))))?.fields).toEqual({ "variants.1.price": "This size would cost less than zero." });

    const many = Array.from({ length: 21 }, (_, i) => ({ name: `S${i}`, priceDeltaMinor: 0, enabled: true }));
    expect((await fieldsOf(saveMenuItem(router, cafe, null, item(cat, { variants: many }))))?.fields)
      .toEqual({ variants: "An item can have at most 20 sizes." });
  });

  it("refuses another business's category and unknown sizes", async () => {
    expect((await fieldsOf(saveMenuItem(router, cafe, null, item(GRILL_CATEGORY)))))
      .toEqual({ code: "VALIDATION_FAILED", fields: { categoryId: "Choose a category." } });

    const { id } = await saveMenuItem(router, cafe, null, item(cat, { name: "Sized" }));
    expect((await fieldsOf(saveMenuItem(router, cafe, id, item(cat, {
      variants: [{ id: "00000000-0000-4000-9100-0000000000b1", name: "Small", priceDeltaMinor: 0, enabled: true }],
    }))))?.fields).toEqual({ "variants.0.name": "This size was changed elsewhere. Reload the page and try again." });
  });

  it("rejects a blank or long category name", async () => {
    expect((await fieldsOf(createCategory(router, cafe, { name: "", published: true })))?.fields).toEqual({ name: "Enter a name." });
    expect((await fieldsOf(createCategory(router, cafe, { name: "x".repeat(101), published: true })))?.fields)
      .toEqual({ name: "Use at most 100 characters." });
  });
});

describe("availability, order and archiving", () => {
  it("marks an item sold out and back", async () => {
    const { id: cat } = await createCategory(router, cafe, { name: "Sold Out Test", published: true });
    const { id } = await saveMenuItem(router, cafe, null, item(cat, { name: "Wings" }));
    await setItemAvailability(router, cafe, id, false);
    expect((await getMenuItem(router, cafe, id)).available).toBe(false);
    await setItemAvailability(router, cafe, id, true);
    expect((await getMenuItem(router, cafe, id)).available).toBe(true);
  });

  it("moves categories and items up and down; the ends don't move", async () => {
    const ids: string[] = [];
    for (const name of ["Order A", "Order B", "Order C"]) ids.push((await createCategory(router, cafe, { name, published: true })).id);
    const order = async () => (await listCategoryOptions(router, cafe)).map((c) => c.name).filter((n) => n.startsWith("Order"));

    await moveCategory(router, cafe, ids[2]!, "up");
    expect(await order()).toEqual(["Order A", "Order C", "Order B"]);
    await moveCategory(router, cafe, ids[2]!, "up");
    expect(await order()).toEqual(["Order C", "Order A", "Order B"]);
    const last = (await listCategoryOptions(router, cafe)).at(-1)!;
    await moveCategory(router, cafe, last.id, "down"); // already last: no change
    expect((await listCategoryOptions(router, cafe)).at(-1)!.id).toBe(last.id);

    const a = (await saveMenuItem(router, cafe, null, item(ids[0]!, { name: "First" }))).id;
    const b = (await saveMenuItem(router, cafe, null, item(ids[0]!, { name: "Second" }))).id;
    await moveMenuItem(router, cafe, b, "up");
    await moveMenuItem(router, cafe, b, "up"); // already first: no change
    await moveMenuItem(router, cafe, a, "down"); // already last: no change
    const names = (await getAdminMenu(router, cafe)).find((c) => c.id === ids[0])!.items.map((i) => i.name);
    expect(names).toEqual(["Second", "First"]);
  });

  it("archives items, then their empty category; addresses stay taken", async () => {
    const { id: cat } = await createCategory(router, cafe, { name: "Seasonal", published: true });
    const { id } = await saveMenuItem(router, cafe, null, item(cat, { name: "Mango Shake" }));

    await expect(archiveCategory(router, cafe, cat)).rejects.toMatchObject({
      code: "VALIDATION_FAILED", message: "Move or archive this category's items first.",
    });
    await archiveMenuItem(router, cafe, id);
    await expect(getMenuItem(router, cafe, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await archiveCategory(router, cafe, cat);

    expect((await getAdminMenu(router, cafe)).some((c) => c.id === cat)).toBe(false);
    expect((await listCategoryOptions(router, cafe)).some((c) => c.id === cat)).toBe(false);
    await expect(archiveCategory(router, cafe, cat)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(saveMenuItem(router, cafe, null, item(cat))).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    const { id: again } = await createCategory(router, cafe, { name: "Seasonal", published: true });
    expect(await slugOf("categories", again)).toBe("seasonal-2");
    const { id: shake } = await saveMenuItem(router, cafe, null, item(again, { name: "Mango Shake" }));
    expect(await slugOf("menu_items", shake)).toBe("mango-shake-2");
  });
});

describe("access", () => {
  it("staff without menu.manage can read the menu but not change it", async () => {
    expect((await getAdminMenu(router, cashier)).flatMap((c) => c.items.map((i) => i.name)))
      .toEqual(["Grill Burger", "Chicken Wrap", "Wrap Platter"]);
    const forbidden = { code: "FORBIDDEN" };
    await expect(createCategory(router, cashier, { name: "Nope", published: true })).rejects.toMatchObject(forbidden);
    await expect(updateCategory(router, cashier, GRILL_CATEGORY, { name: "Nope", published: true })).rejects.toMatchObject(forbidden);
    await expect(saveMenuItem(router, cashier, GRILL_ITEM, item(GRILL_CATEGORY))).rejects.toMatchObject(forbidden);
    await expect(setItemAvailability(router, cashier, GRILL_ITEM, false)).rejects.toMatchObject(forbidden);
    await expect(archiveMenuItem(router, cashier, GRILL_ITEM)).rejects.toMatchObject(forbidden);
    await expect(moveMenuItem(router, cashier, GRILL_ITEM, "down")).rejects.toMatchObject(forbidden);
  });

  it("a role with no menu access can't even read it", async () => {
    const none = { ...cashier, permissions: new Set<never>() };
    await expect(getAdminMenu(router, none)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("another business's categories and items are not found, and stay unchanged", async () => {
    const notFound = { code: "NOT_FOUND" };
    await expect(getMenuItem(router, cafe, GRILL_ITEM)).rejects.toMatchObject(notFound);
    await expect(updateCategory(router, cafe, GRILL_CATEGORY, { name: "Hacked", published: false })).rejects.toMatchObject(notFound);
    await expect(archiveCategory(router, cafe, GRILL_CATEGORY)).rejects.toMatchObject(notFound);
    await expect(moveCategory(router, cafe, GRILL_CATEGORY, "down")).rejects.toMatchObject(notFound);
    await expect(saveMenuItem(router, cafe, GRILL_ITEM, item(GRILL_CATEGORY))).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(setItemAvailability(router, cafe, GRILL_ITEM, false)).rejects.toMatchObject(notFound);
    await expect(archiveMenuItem(router, cafe, GRILL_ITEM)).rejects.toMatchObject(notFound);
    await expect(moveMenuItem(router, cafe, GRILL_ITEM, "up")).rejects.toMatchObject(notFound);
    await expect(getMenuItem(router, cafe, "not-a-uuid")).rejects.toMatchObject(notFound);

    const { rows } = await owner.query(
      `select c.name, c.archived_at, i.available, i.archived_at as item_archived
         from app.categories c join app.menu_items i on i.category_id = c.id and i.tenant_id = c.tenant_id
        where c.id = $1 and i.id = $2`,
      [GRILL_CATEGORY, GRILL_ITEM],
    );
    expect(rows[0]).toEqual({ name: "Burgers", archived_at: null, available: true, item_archived: null });
  });

  it("uses the role's permissions, not just its name", () => {
    expect(permissionsFor("admin").has("menu.manage")).toBe(true);
    expect(permissionsFor("branch_manager").has("menu.manage")).toBe(false);
  });
});

// Storefront merchandising (ADR-025) as the runtime roles: badges and featured items, category
// photos, the storefront settings and social links, and what the public storefront shows.
// Menu rows go to Test Cafe with unique names (other tests check Test Grill's and Test Pizza's
// menus). Settings and contact links go to Test Bakery, which no other test reads them from.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createCategory, createDeploymentRouter, createS3Storage, getAdminMenu, getContactDetails, getMenuItem, getStorefront,
  getStorefrontSettings, publicImageUrl, requireTenantAccess, resolvePrincipal, resolveSite, saveContactDetails, saveMenuItem,
  saveStorefrontSettings, updateCategory, type MediaDeps, type MenuItemInput, type Site, type StorefrontSettingsInput,
  type TenantContext,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 2 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 4 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 1 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const status = JSON.parse(execFileSync("pnpm", ["exec", "supabase", "status", "-o", "json"], { encoding: "utf8" }));
const deps: MediaDeps = {
  router: createDeploymentRouter({ "00000000-0000-4000-c000-000000000001": app }),
  storage: createS3Storage({
    endpoint: status.STORAGE_S3_URL, region: status.S3_PROTOCOL_REGION, bucket: "media",
    accessKeyId: status.S3_PROTOCOL_ACCESS_KEY_ID, secretAccessKey: status.S3_PROTOCOL_ACCESS_KEY_SECRET,
  }),
};
const router = deps.router;
const ISSUER = "http://127.0.0.1:54321/auth/v1";
const CAFE = "00000000-0000-4000-a000-00000000000c";
const BAKERY = "00000000-0000-4000-a000-00000000000d";
const GRILL = "00000000-0000-4000-a000-00000000000a";

let cafe: TenantContext;
let bakery: TenantContext;
let cashier: TenantContext; // Test Grill's cashier: no menu.manage or branding.manage
let cafeSite: Site;
let bakerySite: Site;
beforeAll(async () => {
  const sign = (n: string, email: string) =>
    resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
  cafe = await requireTenantAccess(platform, await sign("10", "owner.cafe@example.test"), CAFE);
  bakery = await requireTenantAccess(platform, await sign("11", "owner.bakery@example.test"), BAKERY);
  cashier = await requireTenantAccess(platform, await sign("06", "cashier.grill@example.test"), GRILL);
  cafeSite = (await resolveSite(platform, "testcafe.localhost"))!;
  bakerySite = (await resolveSite(platform, "testbakery.localhost"))!;
});

/** A ready asset row with no file behind it (enough to save and sign a link). */
async function fakeAsset(tenantId: string, purpose: "menu" | "branding", state = "ready"): Promise<string> {
  const id = randomUUID();
  const ready = state === "ready";
  await owner.query(
    `insert into app.media_assets (tenant_id, id, purpose, status, upload_key, storage_key, content_type, byte_size, width, height,
                                   checksum_sha256, created_by, upload_expires_at, ready_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $1, now() + interval '2 minutes', $11)`,
    [tenantId, id, purpose, state, `tenants/${tenantId}/uploads/${id}`, ready ? `tenants/${tenantId}/${purpose}/${id}.webp` : null,
     ready ? "image/webp" : null, ready ? 100 : null, ready ? 100 : null, ready ? "a".repeat(64) : null, ready ? new Date() : null],
  );
  return id;
}

const item = (categoryId: string, name: string, over: Partial<MenuItemInput> = {}): MenuItemInput => ({
  categoryId, name, description: "", basePriceMinor: 500, published: true, available: true,
  variants: [], modifierGroupIds: [], imageAssetId: null, ...over,
});
const fields = (p: Promise<unknown>) => p.then(() => ({}), (e) => e.fields ?? e);
const tag = () => randomUUID().slice(0, 6);

describe("badges and featured items", () => {
  it("saves them, reads them back in a fixed order, and shows them on the storefront", async () => {
    const t = tag();
    const { id: categoryId } = await createCategory(router, cafe, { name: `Promo ${t}`, published: true });
    const { id } = await saveMenuItem(router, cafe, null, item(categoryId, `Rings ${t}`, { featured: true, badges: ["spicy", "new"] }));
    expect(await getMenuItem(router, cafe, id)).toMatchObject({ featured: true, badges: ["new", "spicy"] });

    const shown = (await getStorefront(router, cafeSite)).menu.find((c) => c.id === categoryId)!.items[0]!;
    expect(shown).toMatchObject({ name: `Rings ${t}`, featured: true, badges: ["new", "spicy"] });

    // Left out (older callers): not featured, no badges.
    await saveMenuItem(router, cafe, id, item(categoryId, `Rings ${t}`));
    expect(await getMenuItem(router, cafe, id)).toMatchObject({ featured: false, badges: [] });
  });

  it("refuses more than two badges, unknown ones and repeats", async () => {
    const { id: categoryId } = await createCategory(router, cafe, { name: `Promo ${tag()}`, published: true });
    const save = (badges: string[]) => fields(saveMenuItem(router, cafe, null, item(categoryId, `Bad ${tag()}`, { badges: badges as never })));
    expect(await save(["new", "deal", "spicy"])).toEqual({ badges: "Choose at most 2 badges." });
    expect(await save(["cheap"])).toEqual({ "badges.0": "Choose a badge from the list." });
    // A repeat is tidied away, not refused.
    const { id } = await saveMenuItem(router, cafe, null, item(categoryId, `Twice ${tag()}`, { badges: ["deal", "deal"] }));
    expect((await getMenuItem(router, cafe, id)).badges).toEqual(["deal"]);
  });

  it("the database refuses unknown badges and more than two, even without the server's checks", async () => {
    const { id: categoryId } = await createCategory(router, cafe, { name: `Promo ${tag()}`, published: true });
    const { id } = await saveMenuItem(router, cafe, null, item(categoryId, `Raw ${tag()}`));
    for (const badges of ["{cheap}", "{new,deal,spicy}"]) {
      await expect(owner.query("update app.menu_items set badges = $2 where tenant_id = $1 and id = $3", [CAFE, badges, id]))
        .rejects.toMatchObject({ code: "23514" });
    }
  });
});

describe("category photos", () => {
  it("adds, keeps and removes a category's photo; customers get a link only while the category is public", async () => {
    const photo = await fakeAsset(CAFE, "menu");
    const { id } = await createCategory(router, cafe, { name: `Tiles ${tag()}`, published: true, imageAssetId: photo });
    // A category needs an item to show on the storefront.
    await saveMenuItem(router, cafe, null, item(id, `Tile item ${tag()}`));
    const category = async () => (await getAdminMenu(router, cafe)).find((c) => c.id === id)!;
    expect((await category()).imageAssetId).toBe(photo);
    expect((await getStorefront(router, cafeSite)).menu.find((c) => c.id === id)?.imageAssetId).toBe(photo);
    expect(await publicImageUrl(deps, cafeSite, photo)).toMatch(/^http/);

    // Saving without the field keeps the photo; hiding the category hides its photo link.
    await updateCategory(router, cafe, id, { name: "Renamed tile", published: false });
    expect((await category()).imageAssetId).toBe(photo);
    expect(await publicImageUrl(deps, cafeSite, photo)).toBeNull();

    await updateCategory(router, cafe, id, { name: "Renamed tile", published: true, imageAssetId: null });
    expect((await category()).imageAssetId).toBeNull();
    expect(await publicImageUrl(deps, cafeSite, photo)).toBeNull();
  });

  it("refuses another business's photo, a logo and an unfinished upload", async () => {
    const { id } = await createCategory(router, cafe, { name: `Tiles ${tag()}`, published: true });
    for (const photo of [await fakeAsset(GRILL, "menu"), await fakeAsset(CAFE, "branding"), await fakeAsset(CAFE, "menu", "pending")]) {
      expect(await fields(updateCategory(router, cafe, id, { name: "Tiles", published: true, imageAssetId: photo })))
        .toEqual({ imageAssetId: "Upload the photo again." });
      expect(await fields(createCategory(router, cafe, { name: `Tiles ${tag()}`, published: true, imageAssetId: photo })))
        .toEqual({ imageAssetId: "Upload the photo again." });
    }
  });

  it("the database refuses another business's photo on a category", async () => {
    const { id } = await createCategory(router, cafe, { name: `Tiles ${tag()}`, published: true });
    const other = await fakeAsset(GRILL, "menu");
    await expect(owner.query("update app.categories set image_asset_id = $3 where tenant_id = $1 and id = $2", [CAFE, id, other]))
      .rejects.toMatchObject({ code: "23503" });
  });

  it("staff without menu.manage can't change a category", async () => {
    await expect(createCategory(router, cashier, { name: "Nope", published: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("storefront settings", () => {
  const input = (over: Partial<StorefrontSettingsInput> = {}): StorefrontSettingsInput => ({
    announcementText: "", announcementCategoryId: "", suggestionCategoryId: "",
    showFeatured: true, showDeals: true, showReorder: true, ...over,
  });

  it("saves the offer bar, suggestion and sections; the storefront shows only public categories", async () => {
    const drinks = (await owner.query(
      "insert into app.categories (tenant_id, name, slug, published) values ($1, 'Drinks', $2, true) returning id",
      [BAKERY, `d-${tag()}`],
    )).rows[0].id as string;
    await owner.query("insert into app.menu_items (tenant_id, category_id, name, slug, base_price_minor, published) values ($1, $2, 'Tea', $3, 100, true)",
      [BAKERY, drinks, `i-${tag()}`]);

    const saved = await saveStorefrontSettings(router, bakery, input({
      announcementText: "  Free tea today  ", announcementCategoryId: drinks, suggestionCategoryId: drinks, showDeals: false,
    }));
    expect(saved).toEqual({
      announcementText: "Free tea today", announcementCategoryId: drinks, suggestionCategoryId: drinks,
      showFeatured: true, showDeals: false, showReorder: true,
    });
    expect(await getStorefrontSettings(router, bakery)).toEqual(saved);
    const slug = (await owner.query("select slug from app.categories where id = $1", [drinks])).rows[0].slug;
    expect((await getStorefront(router, bakerySite)).merchandising).toEqual({
      announcement: { text: "Free tea today", categorySlug: slug },
      suggestionCategoryId: drinks,
      sections: { featured: true, deals: false, reorder: true },
    });

    // Hidden later: the bar stays without a link, and nothing is suggested.
    await owner.query("update app.categories set published = false where id = $1", [drinks]);
    expect((await getStorefront(router, bakerySite)).merchandising).toMatchObject({
      announcement: { text: "Free tea today", categorySlug: null }, suggestionCategoryId: null,
    });

    // Cleared.
    await saveStorefrontSettings(router, bakery, input());
    expect((await getStorefront(router, bakerySite)).merchandising).toMatchObject({ announcement: null, suggestionCategoryId: null });
  });

  it("refuses long or multi-line text, and another business's or an archived category", async () => {
    const archived = (await owner.query(
      "insert into app.categories (tenant_id, name, slug, published, archived_at) values ($1, 'Old', $2, false, now()) returning id",
      [BAKERY, `o-${tag()}`],
    )).rows[0].id as string;
    const grillCategory = (await owner.query("select id from app.categories where tenant_id = $1 limit 1", [GRILL])).rows[0].id;
    expect(await fields(saveStorefrontSettings(router, bakery, input({ announcementText: "x".repeat(141) }))))
      .toEqual({ announcementText: "Use at most 140 characters." });
    expect(await fields(saveStorefrontSettings(router, bakery, input({ announcementText: "one\ntwo" }))))
      .toEqual({ announcementText: "Keep it to one line." });
    expect(await fields(saveStorefrontSettings(router, bakery, input({ suggestionCategoryId: grillCategory }))))
      .toEqual({ suggestionCategoryId: "Choose a category." });
    expect(await fields(saveStorefrontSettings(router, bakery, input({ announcementCategoryId: archived }))))
      .toEqual({ announcementCategoryId: "Choose a category." });
    expect(await fields(saveStorefrontSettings(router, bakery, input({ suggestionCategoryId: "not-an-id" }))))
      .toEqual({ suggestionCategoryId: "Choose a category." });
  });

  it("the database refuses another business's category", async () => {
    const grillCategory = (await owner.query("select id from app.categories where tenant_id = $1 limit 1", [GRILL])).rows[0].id;
    await expect(owner.query("update app.business_settings set suggestion_category_id = $2 where tenant_id = $1", [BAKERY, grillCategory]))
      .rejects.toMatchObject({ code: "23503" });
  });

  it("staff without branding.manage can't read or change them", async () => {
    await expect(getStorefrontSettings(router, cashier)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(saveStorefrontSettings(router, cashier, input())).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("social links", () => {
  const contact = { phone: "", whatsapp: "", email: "", address: "" };

  it("saves https links to each network, adding https:// when left out, and shows them on the storefront", async () => {
    const saved = await saveContactDetails(router, bakery, {
      ...contact, instagram: "instagram.com/testbakery", facebook: "https://www.facebook.com/testbakery", tiktok: "https://tiktok.com/@testbakery",
    });
    expect(saved).toMatchObject({
      instagram: "https://instagram.com/testbakery", facebook: "https://www.facebook.com/testbakery", tiktok: "https://tiktok.com/@testbakery",
    });
    expect(await getContactDetails(router, bakery)).toEqual(saved);
    expect((await getStorefront(router, bakerySite)).contact).toMatchObject({ instagram: "https://instagram.com/testbakery" });

    // Left out: cleared.
    expect(await saveContactDetails(router, bakery, contact)).toMatchObject({ instagram: null, facebook: null, tiktok: null });
  });

  it("refuses links to other sites, plain http, a bare domain and passwords in the link", async () => {
    for (const bad of ["https://example.com/testbakery", "http://instagram.com/testbakery", "https://instagram.com/",
      "https://user:pw@instagram.com/x", "https://instagram.com.evil.test/x", "javascript:alert(1)"]) {
      expect(await fields(saveContactDetails(router, bakery, { ...contact, instagram: bad })), bad)
        .toEqual({ instagram: "Paste the link to your Instagram page, like https://instagram.com/yourname." });
    }
  });
});

// Storefront promo banners (ADR-025, slice 2) as the runtime roles: saving, limits, photo and
// link rules, order, permissions, and what the public storefront shows. Banners go to Test Cafe
// (menu rows with unique names; no other database test reads its banners) and are removed
// before each test.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  archiveMenuItem, createBanner, createCategory, createDeploymentRouter, createS3Storage, deleteBanner, getStorefront,
  listBanners, moveBanner, publicImageUrl, requireTenantAccess, resolvePrincipal, resolveSite, saveMenuItem, setBannerActive,
  updateBanner, updateCategory, type BannerInput, type MediaDeps, type MenuItemInput, type Site, type TenantContext,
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
const GRILL = "00000000-0000-4000-a000-00000000000a";

let cafe: TenantContext;
let grill: TenantContext;
let cashier: TenantContext; // Test Grill's cashier: no branding.manage
let cafeSite: Site;
beforeAll(async () => {
  const sign = (n: string, email: string) =>
    resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
  cafe = await requireTenantAccess(platform, await sign("10", "owner.cafe@example.test"), CAFE);
  grill = await requireTenantAccess(platform, await sign("02", "owner.grill@example.test"), GRILL);
  cashier = await requireTenantAccess(platform, await sign("06", "cashier.grill@example.test"), GRILL);
  cafeSite = (await resolveSite(platform, "testcafe.localhost"))!;
});
beforeEach(async () => {
  await owner.query("delete from app.storefront_banners where tenant_id = $1", [CAFE]);
});

/** An asset row with no file behind it (enough to save and sign a link). */
async function fakeAsset(
  tenantId: string, { purpose = "branding", width = 1600, height = 800, state = "ready" }:
  { purpose?: "menu" | "branding"; width?: number; height?: number; state?: string } = {},
): Promise<string> {
  const id = randomUUID();
  const ready = state === "ready";
  await owner.query(
    `insert into app.media_assets (tenant_id, id, purpose, status, upload_key, storage_key, content_type, byte_size, width, height,
                                   checksum_sha256, created_by, upload_expires_at, ready_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $1, now() + interval '2 minutes', $12)`,
    [tenantId, id, purpose, state, `tenants/${tenantId}/uploads/${id}`, ready ? `tenants/${tenantId}/${purpose}/${id}.webp` : null,
     ready ? "image/webp" : null, ready ? 100 : null, ready ? width : null, ready ? height : null,
     ready ? "a".repeat(64) : null, ready ? new Date() : null],
  );
  return id;
}

const tag = () => randomUUID().slice(0, 6);
const fields = (p: Promise<unknown>) => p.then(() => ({}), (e) => e.fields ?? e);
const menuItem = (categoryId: string, name: string): MenuItemInput => ({
  categoryId, name, description: "", basePriceMinor: 500, published: true, available: true,
  variants: [], modifierGroupIds: [], imageAssetId: null,
});
const banner = (imageAssetId: string, over: Partial<BannerInput> = {}): BannerInput => ({
  imageAssetId, headline: "", body: "", buttonText: "", linkType: "none", linkId: "", active: true, ...over,
});
/** A public category with one item on Test Cafe's menu. */
async function publicItem() {
  const { id: categoryId } = await createCategory(router, cafe, { name: `Deals ${tag()}`, published: true });
  const { id: itemId } = await saveMenuItem(router, cafe, null, menuItem(categoryId, `Deal item ${tag()}`));
  const slug = (await getStorefront(router, cafeSite)).menu.find((c) => c.id === categoryId)!.slug;
  return { categoryId, itemId, slug };
}

describe("saving banners", () => {
  it("creates, edits, switches off and deletes a banner", async () => {
    const photo = await fakeAsset(CAFE);
    const { itemId } = await publicItem();
    const saved = await createBanner(router, cafe, banner(photo, {
      headline: "  Midnight deal  ", body: "Two for one", buttonText: "Order now", linkType: "item", linkId: itemId,
    }));
    expect(saved).toEqual({
      id: saved.id, imageAssetId: photo, headline: "Midnight deal", body: "Two for one", buttonText: "Order now",
      linkType: "item", linkId: itemId, active: true,
    });

    // Without a link, the button text is dropped; empty text becomes null.
    const edited = await updateBanner(router, cafe, saved.id, banner(photo, { headline: "Lunch", active: false }));
    expect(edited).toMatchObject({ headline: "Lunch", body: null, buttonText: null, linkType: "none", linkId: null, active: false });

    await setBannerActive(router, cafe, saved.id, true);
    expect((await listBanners(router, cafe))[0]?.active).toBe(true);
    await deleteBanner(router, cafe, saved.id);
    expect(await listBanners(router, cafe)).toEqual([]);
    await expect(deleteBanner(router, cafe, saved.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("checks the text, the button and the link", async () => {
    const photo = await fakeAsset(CAFE);
    const save = (over: Partial<BannerInput>) => fields(createBanner(router, cafe, banner(photo, over)));
    expect(await save({ headline: "x".repeat(61) })).toEqual({ headline: "Use at most 60 characters." });
    expect(await save({ body: "line one\nline two" })).toEqual({ body: "Keep it to one line." });
    expect(await save({ buttonText: "Order now" })).toEqual({ buttonText: "Choose where the button goes, or leave this empty." });
    expect(await save({ linkType: "item", linkId: "" , buttonText: "Go" })).toEqual({ linkId: "Choose a menu item." });
    expect(await save({ linkType: "category", linkId: randomUUID() })).toEqual({ buttonText: "Enter the button's text, like Order now." });
    // Another business's item, or an unknown category, is refused with a field message.
    const { id: grillCategory } = await createCategory(router, grill, { name: `Grill ${tag()}`, published: false });
    const { id: grillItem } = await saveMenuItem(router, grill, null, menuItem(grillCategory, `Grill item ${tag()}`));
    expect(await save({ linkType: "item", linkId: grillItem, buttonText: "Go" })).toEqual({ linkId: "Choose a menu item." });
    expect(await save({ linkType: "category", linkId: randomUUID(), buttonText: "Go" })).toEqual({ linkId: "Choose a category." });
    // An archived item can't be linked.
    const { itemId } = await publicItem();
    await archiveMenuItem(router, cafe, itemId);
    expect(await save({ linkType: "item", linkId: itemId, buttonText: "Go" })).toEqual({ linkId: "Choose a menu item." });
    expect(await listBanners(router, cafe)).toEqual([]);
  });

  it("takes only this business's ready, wide branding photos", async () => {
    const save = (imageAssetId: string) => fields(createBanner(router, cafe, banner(imageAssetId)));
    const again = { imageAssetId: "Upload the banner photo again." };
    const wide = { imageAssetId: "Use a wide photo, at least 800 pixels across." };
    expect(await save(await fakeAsset(CAFE, { width: 700, height: 350 }))).toEqual(wide);
    expect(await save(await fakeAsset(CAFE, { width: 1000, height: 1000 }))).toEqual(wide);
    expect(await save(await fakeAsset(CAFE, { purpose: "menu" }))).toEqual(again);
    expect(await save(await fakeAsset(CAFE, { state: "pending" }))).toEqual(again);
    expect(await save(await fakeAsset(GRILL))).toEqual(again);
    expect(await save("not-a-photo")).toEqual({ imageAssetId: "Upload a banner photo." });
  });

  it("keeps at most five banners, even with saves at the same moment", async () => {
    const photo = await fakeAsset(CAFE);
    const results = await Promise.allSettled(Array.from({ length: 7 }, () => createBanner(router, cafe, banner(photo))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
    const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(refused.reason).toMatchObject({ code: "VALIDATION_FAILED", fields: { form: "You can have up to 5 banners. Delete one first." } });
    expect(await listBanners(router, cafe)).toHaveLength(5);
  });

  it("moves banners up and down, and keeps the order after a delete", async () => {
    const photo = await fakeAsset(CAFE);
    const a = await createBanner(router, cafe, banner(photo, { headline: "A" }));
    const b = await createBanner(router, cafe, banner(photo, { headline: "B" }));
    const c = await createBanner(router, cafe, banner(photo, { headline: "C" }));
    const order = async () => (await listBanners(router, cafe)).map((x) => x.headline);
    expect(await order()).toEqual(["A", "B", "C"]);
    await moveBanner(router, cafe, c.id, "up");
    expect(await order()).toEqual(["A", "C", "B"]);
    await moveBanner(router, cafe, a.id, "up"); // already first: nothing changes
    await moveBanner(router, cafe, a.id, "down");
    expect(await order()).toEqual(["C", "A", "B"]);
    await deleteBanner(router, cafe, a.id);
    const rows = (await owner.query("select sort_order from app.storefront_banners where tenant_id = $1 order by sort_order", [CAFE])).rows;
    expect(rows.map((r) => r.sort_order)).toEqual([0, 1]);
    expect(await order()).toEqual(["C", "B"]);
    void b;
  });

  it("only owners and admins manage banners, and never another business's", async () => {
    const photo = await fakeAsset(CAFE);
    const saved = await createBanner(router, cafe, banner(photo));
    await expect(listBanners(router, cashier)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createBanner(router, cashier, banner(photo))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(setBannerActive(router, cashier, saved.id, false)).rejects.toMatchObject({ code: "FORBIDDEN" });
    // Test Grill's owner can't see, change, move or delete Test Cafe's banner.
    expect(await listBanners(router, grill)).toEqual([]);
    await expect(updateBanner(router, grill, saved.id, banner(await fakeAsset(GRILL)))).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(setBannerActive(router, grill, saved.id, false)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(moveBanner(router, grill, saved.id, "down")).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(deleteBanner(router, grill, saved.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await listBanners(router, cafe))[0]?.active).toBe(true);
  });
});

describe("banners on the storefront", () => {
  it("shows switched-on banners in order, with buttons only for public targets", async () => {
    const { categoryId, itemId, slug } = await publicItem();
    const first = await fakeAsset(CAFE);
    const second = await fakeAsset(CAFE);
    const off = await fakeAsset(CAFE);
    const itemBanner = await createBanner(router, cafe, banner(first, { headline: "Item", buttonText: "Order now", linkType: "item", linkId: itemId }));
    await createBanner(router, cafe, banner(second, { buttonText: "See deals", linkType: "category", linkId: categoryId }));
    await createBanner(router, cafe, banner(off, { headline: "Off", active: false }));

    const shown = async () => (await getStorefront(router, cafeSite)).banners;
    expect(await shown()).toEqual([
      { id: itemBanner.id, imageAssetId: first, headline: "Item", body: null, action: { text: "Order now", type: "item", itemId } },
      { id: expect.any(String), imageAssetId: second, headline: null, body: null, action: { text: "See deals", type: "category", slug } },
    ]);

    // Customers get photo links for switched-on banners only.
    expect(await publicImageUrl(deps, cafeSite, first)).toMatch(/^http/);
    expect(await publicImageUrl(deps, cafeSite, off)).toBeNull();

    // A hidden category takes both buttons away (its item isn't public either); the banners stay.
    await updateCategory(router, cafe, categoryId, { name: "Hidden deals", published: false });
    expect((await shown()).map((b) => b.action)).toEqual([null, null]);
  });

  it("leaves out a banner whose photo isn't ready", async () => {
    const photo = await fakeAsset(CAFE);
    await createBanner(router, cafe, banner(photo));
    await owner.query("update app.media_assets set status = 'rejected' where tenant_id = $1 and id = $2", [CAFE, photo]);
    expect((await getStorefront(router, cafeSite)).banners).toEqual([]);
  });
});

describe("the database", () => {
  it("refuses a button without a link, two links, and another business's photo", async () => {
    const photo = await fakeAsset(CAFE);
    const { categoryId, itemId } = await publicItem();
    const insert = (cols: string, values: unknown[]) =>
      owner.query(`insert into app.storefront_banners (tenant_id, image_asset_id${cols}) values ($1, $2${values.map((_, i) => `, $${i + 3}`).join("")})`,
        [CAFE, photo, ...values]);
    await expect(insert(", button_text", ["Go"])).rejects.toMatchObject({ code: "23514" });
    await expect(insert(", button_text, link_item_id, link_category_id", ["Go", itemId, categoryId])).rejects.toMatchObject({ code: "23514" });
    await expect(insert(", headline", ["x".repeat(61)])).rejects.toMatchObject({ code: "23514" });
    await expect(owner.query("insert into app.storefront_banners (tenant_id, image_asset_id) values ($1, $2)", [CAFE, await fakeAsset(GRILL)]))
      .rejects.toMatchObject({ code: "23503" });
  });

  it("the app's login can't touch other columns", async () => {
    const photo = await fakeAsset(CAFE);
    const saved = await createBanner(router, cafe, banner(photo));
    const client = await app.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.tenant_id', $1, true)", [CAFE]);
      await expect(client.query("update app.storefront_banners set tenant_id = tenant_id where id = $1", [saved.id]))
        .rejects.toThrow(/permission denied/);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});

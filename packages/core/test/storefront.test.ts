// Public storefront (spec 7.3, 13.3; M3 DOM-001, CAT-002) against the fixtures, as the runtime
// roles. Hidden-data checks write to Test Cafe with unique names; the logo check uses Test
// Pizza's published branding. No files are created (links are only signed).
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDeploymentRouter, createS3Storage, getStorefront, previewStorefront, publicImageUrl, requireTenantAccess,
  resolvePrincipal, resolveSite, type MediaDeps, type Site,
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
const PIZZA = "00000000-0000-4000-a000-00000000000b";
const PLATFORM_OWNER = "00000000-0000-4000-d000-000000000001"; // fixture identity; its businesses are cleaned up

let grill: Site;
let pizza: Site;
let cafe: Site;
beforeAll(async () => {
  grill = (await resolveSite(platform, "testgrill.localhost"))!;
  pizza = (await resolveSite(platform, "testpizza.localhost"))!;
  cafe = (await resolveSite(platform, "testcafe.localhost"))!;
});

/** A ready asset row with no file behind it (enough to sign a link). */
async function fakeAsset(tenantId: string, purpose: "menu" | "branding"): Promise<string> {
  const id = randomUUID();
  await owner.query(
    `insert into app.media_assets (tenant_id, id, purpose, status, upload_key, storage_key, content_type, byte_size, width, height,
                                   checksum_sha256, created_by, upload_expires_at, ready_at)
     values ($1, $2, $3, 'ready', $4, $5, 'image/webp', 100, 100, 100, $6, $1, now(), now())`,
    [tenantId, id, purpose, `tenants/${tenantId}/uploads/${id}`, `tenants/${tenantId}/${purpose}/${id}.webp`, "a".repeat(64)],
  );
  return id;
}

/** A business straight in the registry with one active domain (cleaned up with the fixtures). */
async function business(state: "suspended" | "archived" | "onboarding", domainStatus = "active") {
  const slug = `t${randomUUID().slice(0, 8)}`;
  const { rows: [t] } = await owner.query(
    `insert into platform.tenants (name, slug, deployment_id, status, created_by)
     values ('Registry Test', $1, '00000000-0000-4000-c000-000000000001', $2, $3) returning id`,
    [slug, state, PLATFORM_OWNER],
  );
  await owner.query(
    `insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary, verified_at)
     values ($1, $2, 'platform_subdomain', $3, true, false, now())`,
    [t.id, `${slug}.localhost`, domainStatus],
  );
  return `${slug}.localhost`;
}

describe("resolving the host", () => {
  it("finds the business behind an active domain, whatever the case, port or trailing dot", async () => {
    expect(grill).toMatchObject({ slug: "testgrill", name: "Test Grill", status: "active", hostname: "testgrill.localhost" });
    expect(await resolveSite(platform, "TestGrill.LOCALHOST.:3000")).toEqual(grill);
  });

  it("refuses unknown, malformed, staff and inactive hosts", async () => {
    for (const host of ["nobody.localhost", "admin.localhost", "platform.localhost", "", null, "127.0.0.1", "a@testgrill.localhost", "testgrill.localhost/x"]) {
      expect(await resolveSite(platform, host), String(host)).toBeNull();
    }
    expect(await resolveSite(platform, await business("archived"))).toBeNull();
    expect(await resolveSite(platform, await business("onboarding", "disabled"))).toBeNull();
    expect(await resolveSite(platform, await business("onboarding", "pending"))).toBeNull();
  });

  it("reports setting-up and suspended businesses so the page can say so", async () => {
    expect((await resolveSite(platform, await business("onboarding")))?.status).toBe("onboarding");
    expect((await resolveSite(platform, await business("suspended")))?.status).toBe("suspended");
  });
});

describe("what customers see", () => {
  it("published branding, hours, sizes and options; nothing from other businesses", async () => {
    const s = await getStorefront(router, pizza);
    expect(s.theme).toMatchObject({ brandName: "Test Pizza", font: "lora", primaryColor: "#B91C1C" });
    expect(s.currency).toBe("USD");
    expect(s.branches).toEqual([expect.objectContaining({ name: "Downtown", hours: [
      { weekday: 1, opens: "11:00", closes: "22:00" }, { weekday: 5, opens: "11:00", closes: "01:00" },
    ] })]);
    expect(s.branches[0]!.closures).toHaveLength(1);
    expect(s.menu).toEqual([{
      id: expect.any(String), name: "Pizza", slug: "pizza", imageAssetId: null,
      items: [{
        id: "00000000-0000-4000-9000-0000000000b1", name: "Margherita", description: null, priceMinor: 1200,
        sizes: [{ id: expect.any(String), name: "Small", priceMinor: 1200 }, { id: expect.any(String), name: "Large", priceMinor: 1700 }],
        available: true, imageAssetId: null,
        optionGroups: [{ id: expect.any(String), name: "Toppings", minSelections: 0, maxSelections: 3, options: [
          { id: expect.any(String), name: "Olives", priceDeltaMinor: 100 }, { id: expect.any(String), name: "Mushrooms", priceDeltaMinor: 150 },
        ] }],
        featured: false, badges: [],
      }],
    }]);
  });

  it("a business with nothing published shows default branding named after it, and hides draft categories", async () => {
    const s = await getStorefront(router, grill);
    expect(s.theme.brandName).toBe("Test Grill");
    expect(s.menu.map((c) => c.name)).toEqual(["Burgers", "Wraps"]); // not "Seasonal (draft)"
    expect(s.menu.flatMap((c) => c.items.map((i) => i.name))).not.toContain("Margherita");
  });

  it("hides unpublished and archived items, hidden categories, and disabled sizes and options", async () => {
    const tag = randomUUID().slice(0, 6);
    const cat = async (name: string, published: boolean, archived = false) => (await owner.query(
      `insert into app.categories (tenant_id, name, slug, published, archived_at) values ($1, $2, $3, $4, $5) returning id`,
      [CAFE, name, `c-${randomUUID().slice(0, 8)}`, published, archived ? new Date() : null],
    )).rows[0].id as string;
    const item = async (category: string, name: string, over: { published?: boolean; archived?: boolean; available?: boolean } = {}) => (await owner.query(
      `insert into app.menu_items (tenant_id, category_id, name, slug, base_price_minor, published, available, archived_at)
       values ($1, $2, $3, $4, 500, $5, $6, $7) returning id`,
      [CAFE, category, name, `i-${randomUUID().slice(0, 8)}`, over.published ?? true, over.available ?? true, over.archived ? new Date() : null],
    )).rows[0].id as string;

    const shown = await cat(`Shown ${tag}`, true);
    const visible = await item(shown, `Visible ${tag}`);
    await item(shown, `Sold out ${tag}`, { available: false });
    await item(shown, `Unpublished ${tag}`, { published: false });
    await item(shown, `Archived ${tag}`, { archived: true });
    await item(await cat(`Hidden ${tag}`, false), `In hidden ${tag}`);
    await item(await cat(`Archived cat ${tag}`, true, true), `In archived ${tag}`);
    await owner.query(
      `insert into app.item_variants (tenant_id, item_id, name, price_delta_minor, enabled, sort_order) values
         ($1, $2, 'Regular', 0, true, 1), ($1, $2, 'Off', 100, false, 2), ($1, $2, 'Cheap', -900, true, 3)`, [CAFE, visible]);
    const group = (await owner.query(
      "insert into app.modifier_groups (tenant_id, name, min_selections, max_selections) values ($1, $2, 0, 2) returning id",
      [CAFE, `Dips ${tag}`])).rows[0].id;
    const empty = (await owner.query(
      "insert into app.modifier_groups (tenant_id, name, min_selections, max_selections) values ($1, $2, 0, 1) returning id",
      [CAFE, `Empty ${tag}`])).rows[0].id;
    await owner.query(
      `insert into app.modifier_options (tenant_id, group_id, name, price_delta_minor, enabled) values
         ($1, $2, 'Garlic', 50, true), ($1, $2, 'Gone', 50, false)`, [CAFE, group]);
    await owner.query("insert into app.modifier_options (tenant_id, group_id, name, enabled) values ($1, $2, 'Only off', false)", [CAFE, empty]);
    await owner.query(
      "insert into app.item_modifier_groups (tenant_id, item_id, group_id, display_order) values ($1, $2, $3, 1), ($1, $2, $4, 2)",
      [CAFE, visible, group, empty]);

    const s = await getStorefront(router, cafe);
    const names = s.menu.flatMap((c) => c.items.map((i) => i.name)).filter((n) => n.endsWith(tag));
    expect(names.sort()).toEqual([`Sold out ${tag}`, `Visible ${tag}`]);
    expect(s.menu.map((c) => c.name)).not.toContain(`Hidden ${tag}`);
    const v = s.menu.flatMap((c) => c.items).find((i) => i.id === visible)!;
    // Sizes: disabled ones are left out, and no price goes below zero.
    expect(v.sizes.map((x) => [x.name, x.priceMinor])).toEqual([["Regular", 500], ["Cheap", 0]]);
    // Options: disabled ones are left out, and a group with none left isn't shown.
    expect(v.optionGroups).toEqual([{ id: group, name: `Dips ${tag}`, minSelections: 0, maxSelections: 2, options: [
      { id: expect.any(String), name: "Garlic", priceDeltaMinor: 50 },
    ] }]);
    expect(s.menu.flatMap((c) => c.items).find((i) => i.name === `Sold out ${tag}`)?.available).toBe(false);
    // Only public fields: nothing about sorting, slugs of items, archiving or internal state.
    expect(Object.keys(v).sort()).toEqual(["available", "badges", "description", "featured", "id", "imageAssetId", "name", "optionGroups", "priceMinor", "sizes"]);
  });
});

describe("images customers may see", () => {
  it("a visible item's photo and the published logo and cover get a link; anything else doesn't", async () => {
    const photo = await fakeAsset(PIZZA, "menu");
    const hiddenPhoto = await fakeAsset(PIZZA, "menu");
    const logo = await fakeAsset(PIZZA, "branding");
    const draftLogo = await fakeAsset(PIZZA, "branding");
    const cover = await fakeAsset(PIZZA, "branding");
    const draftCover = await fakeAsset(PIZZA, "branding");
    await owner.query("update app.menu_items set image_asset_id = $1 where id = '00000000-0000-4000-9000-0000000000b1'", [photo]);
    await owner.query(
      `update app.branding set published_logo_asset_id = $1, draft_logo_asset_id = $2,
              published_cover_asset_id = $3, draft_cover_asset_id = $4 where tenant_id = $5`,
      [logo, draftLogo, cover, draftCover, PIZZA],
    );

    expect(await publicImageUrl(deps, pizza, photo)).toMatch(/^http.*X-Amz-Signature=/);
    expect(await publicImageUrl(deps, pizza, logo)).toMatch(/X-Amz-Signature=/);
    expect(await publicImageUrl(deps, pizza, cover)).toMatch(/X-Amz-Signature=/);
    expect((await getStorefront(router, pizza)).logoAssetId).toBe(logo);
    expect((await getStorefront(router, pizza)).coverAssetId).toBe(cover);
    expect((await getStorefront(router, pizza)).menu[0]!.items[0]!.imageAssetId).toBe(photo);
    for (const id of [hiddenPhoto, draftLogo, draftCover, randomUUID(), "not-a-uuid"]) expect(await publicImageUrl(deps, pizza, id)).toBeNull();
    // Test Pizza's photo through another business's storefront: nothing.
    expect(await publicImageUrl(deps, grill, photo)).toBeNull();
  });
});

describe("staff preview", () => {
  it("shows the draft branding to people who manage branding only", async () => {
    const sign = (n: string, email: string) => resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
    const pizzaOwner = await requireTenantAccess(platform, await sign("03", "owner.pizza@example.test"), PIZZA);
    await owner.query(
      `update app.branding set draft_json = jsonb_set(draft_json, '{tagline}', '"Draft tagline"') where tenant_id = $1`, [PIZZA]);
    expect((await previewStorefront(router, pizzaOwner)).theme.tagline).toBe("Draft tagline");
    expect((await getStorefront(router, pizza)).theme.tagline).toBe("Fake slices"); // customers still see the published one

    const cashier = await requireTenantAccess(platform, await sign("06", "cashier.grill@example.test"), "00000000-0000-4000-a000-00000000000a");
    await expect(previewStorefront(router, cashier)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

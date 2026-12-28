// Uploads and item photos (spec 15.4, 21 storage tests; ADR-021) against the local stack's
// private "media" bucket and its S3 keys, as the runtime roles. Writes go to Test Cafe; every
// file created here is removed at the end.
import { execFileSync } from "node:child_process";
import pg from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createCategory, createDeploymentRouter, createS3Storage, finishUpload, getMenuItem, requireTenantAccess, resolvePrincipal,
  saveMenuItem, startUpload, viewUrls, type MediaDeps, type TenantContext,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 2 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 4 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 1 });

const status = JSON.parse(execFileSync("pnpm", ["exec", "supabase", "status", "-o", "json"], { encoding: "utf8" }));
const storage = createS3Storage({
  endpoint: status.STORAGE_S3_URL, region: status.S3_PROTOCOL_REGION, bucket: "media",
  accessKeyId: status.S3_PROTOCOL_ACCESS_KEY_ID, secretAccessKey: status.S3_PROTOCOL_ACCESS_KEY_SECRET,
});
const ISSUER = "http://127.0.0.1:54321/auth/v1";
const SHARED_POOL = "00000000-0000-4000-c000-000000000001";
const deps: MediaDeps = { router: createDeploymentRouter({ [SHARED_POOL]: app }), storage };
const CAFE = "00000000-0000-4000-a000-00000000000c";
const GRILL = "00000000-0000-4000-a000-00000000000a";

let cafe: TenantContext;
let grill: TenantContext; // Test Grill's owner
let cashier: TenantContext; // Test Grill's cashier: no menu.manage
let category: string;
beforeAll(async () => {
  const sign = (n: string, email: string) =>
    resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
  cafe = await requireTenantAccess(platform, await sign("10", "owner.cafe@example.test"), CAFE);
  grill = await requireTenantAccess(platform, await sign("02", "owner.grill@example.test"), GRILL);
  cashier = await requireTenantAccess(platform, await sign("06", "cashier.grill@example.test"), GRILL);
  ({ id: category } = await createCategory(deps.router, cafe, { name: "Photo Tests", published: true }));
});
afterAll(async () => {
  // Remove every menu object the tests left under the test businesses (rows go with the
  // fixtures). Logos belong to the branding tests, which may still be running.
  const { rows } = await owner.query(
    `select upload_key, storage_key from app.media_assets where tenant_id = any($1) and purpose = 'menu'`, [[CAFE, GRILL]],
  );
  await Promise.all(rows.flatMap((r) => [r.upload_key, r.storage_key]).filter(Boolean).map((k) => storage.remove(k).catch(() => undefined)));
  await Promise.all([platform.end(), app.end(), owner.end()]);
});

const photo = (width = 800, height = 600) =>
  sharp({ create: { width, height, channels: 3, background: { r: 230, g: 160, b: 30 } } }).jpeg().toBuffer();
const put = (link: string, body: Buffer, contentType: string) =>
  fetch(link, { method: "PUT", body: new Uint8Array(body), headers: { "Content-Type": contentType } });
const asset = async (id: string) => (await owner.query("select * from app.media_assets where id = $1", [id])).rows[0];
const exists = async (key: string) => (await storage.read(key, 10 * 1024 * 1024)) !== null;

/** Uploads like the browser: intent, PUT, then finish. */
async function upload(ctx: TenantContext, body: Buffer, contentType = "image/jpeg") {
  const intent = await startUpload(deps, ctx, "menu", { contentType, byteSize: body.length });
  expect((await put(intent.uploadUrl, body, contentType)).status).toBe(200);
  return intent;
}

describe("uploading a photo", () => {
  it("checks, re-encodes and stores it; the original is removed and a view link works", async () => {
    const intent = await upload(cafe, await photo(2400, 1200));
    const ready = await finishUpload(deps, cafe, intent.assetId);
    expect(ready).toMatchObject({ assetId: intent.assetId, width: 1600, height: 800 });

    const row = await asset(intent.assetId);
    expect(row).toMatchObject({
      tenant_id: CAFE, purpose: "menu", status: "ready", content_type: "image/webp", width: 1600, height: 800,
      storage_key: `tenants/${CAFE}/menu/${intent.assetId}.webp`, upload_key: `tenants/${CAFE}/uploads/${intent.assetId}`,
    });
    expect(await exists(row.upload_key)).toBe(false);

    const res = await fetch(ready.url);
    expect(res.status).toBe(200);
    expect((await sharp(Buffer.from(await res.arrayBuffer())).metadata()).format).toBe("webp");

    // Finishing twice, even at the same time, gives the same ready asset.
    const [a, b] = await Promise.all([finishUpload(deps, cafe, intent.assetId), finishUpload(deps, cafe, intent.assetId)]);
    expect([a.assetId, b.assetId]).toEqual([intent.assetId, intent.assetId]);
  });

  it("attaches the photo to an item, replaces it and removes it", async () => {
    const first = await finishUpload(deps, cafe, (await upload(cafe, await photo())).assetId);
    const second = await finishUpload(deps, cafe, (await upload(cafe, await photo(500, 500))).assetId);
    const base = {
      categoryId: category, name: "Burger With Photo", description: "", basePriceMinor: 50000, published: true, available: true,
      variants: [], modifierGroupIds: [],
    };
    const { id } = await saveMenuItem(deps.router, cafe, null, { ...base, imageAssetId: first.assetId });
    expect((await getMenuItem(deps.router, cafe, id)).imageAssetId).toBe(first.assetId);
    await saveMenuItem(deps.router, cafe, id, { ...base, imageAssetId: second.assetId });
    expect((await getMenuItem(deps.router, cafe, id)).imageAssetId).toBe(second.assetId);
    await saveMenuItem(deps.router, cafe, id, { ...base, imageAssetId: null });
    expect((await getMenuItem(deps.router, cafe, id)).imageAssetId).toBeNull();

    const urls = await viewUrls(deps, cafe, [first.assetId, second.assetId, "not-an-id"]);
    expect([...urls.keys()].sort()).toEqual([first.assetId, second.assetId].sort());
  });
});

describe("refused uploads", () => {
  it("rejects a disguised file by its contents, keeps the reason and removes the original", async () => {
    const intent = await upload(cafe, Buffer.from("<html><script>alert(1)</script></html>"), "image/png");
    await expect(finishUpload(deps, cafe, intent.assetId)).rejects.toMatchObject({
      code: "VALIDATION_FAILED", fields: { file: "Use a JPEG, PNG or WebP photo." },
    });
    expect(await asset(intent.assetId)).toMatchObject({ status: "rejected", rejection_reason: "Use a JPEG, PNG or WebP photo.", storage_key: null });
    expect(await exists(`tenants/${CAFE}/uploads/${intent.assetId}`)).toBe(false);
    await expect(finishUpload(deps, cafe, intent.assetId)).rejects.toMatchObject({ fields: { file: "Use a JPEG, PNG or WebP photo." } });
  });

  it("rejects a photo that's too small, an upload that never arrived, and one that took too long", async () => {
    const small = await upload(cafe, await photo(150, 150));
    await expect(finishUpload(deps, cafe, small.assetId)).rejects.toMatchObject({ fields: { file: "Use a photo at least 200 × 200 pixels." } });

    const missing = await startUpload(deps, cafe, "menu", { contentType: "image/jpeg", byteSize: 1000 });
    await expect(finishUpload(deps, cafe, missing.assetId)).rejects.toMatchObject({
      fields: { file: "The photo didn't arrive or is larger than 5 MB. Try again." },
    });

    const late = await upload(cafe, await photo());
    await owner.query("update app.media_assets set upload_expires_at = now() - interval '1 second' where id = $1", [late.assetId]);
    await expect(finishUpload(deps, cafe, late.assetId)).rejects.toMatchObject({ fields: { file: "The upload took too long. Try again." } });
    expect(await exists(`tenants/${CAFE}/uploads/${late.assetId}`)).toBe(false);
  });

  it("refuses unsupported types and sizes before giving an upload link", async () => {
    const start = (contentType: string, byteSize: number) => startUpload(deps, cafe, "menu", { contentType, byteSize });
    await expect(start("image/svg+xml", 1000)).rejects.toMatchObject({ fields: { file: "Use a JPEG, PNG or WebP photo." } });
    await expect(start("text/html", 1000)).rejects.toMatchObject({ fields: { file: "Use a JPEG, PNG or WebP photo." } });
    await expect(start("image/jpeg", 0)).rejects.toMatchObject({ fields: { file: "Choose a photo to upload." } });
    await expect(start("image/jpeg", 5 * 1024 * 1024 + 1)).rejects.toMatchObject({ fields: { file: "The photo is larger than 5 MB." } });
  });

  it("an upload link only works for its own file, type and time", { timeout: 15_000 }, async () => {
    const intent = await startUpload(deps, cafe, "menu", { contentType: "image/jpeg", byteSize: 1000 });
    const body = await photo();
    // Another key (here, another business's folder) with the same signature: refused.
    const elsewhere = intent.uploadUrl.replace(`tenants/${CAFE}/`, `tenants/${GRILL}/`);
    expect((await put(elsewhere, body, "image/jpeg")).status).toBe(403);
    // A different content type than the one signed: refused.
    expect((await put(intent.uploadUrl, body, "text/html")).ok).toBe(false);
    // An expired link: refused.
    const short = await storage.signUpload(`tenants/${CAFE}/uploads/expired-link-test`, "image/jpeg", 1);
    // A wide margin: Storage runs in Docker, whose clock can drift a little from this machine's.
    await new Promise((r) => setTimeout(r, 5000));
    expect([400, 403]).toContain((await put(short, body, "image/jpeg")).status); // storage answers 400 "expired"
    expect(await exists(`tenants/${CAFE}/uploads/expired-link-test`)).toBe(false);
  });
});

describe("access", () => {
  it("staff without menu.manage can't start uploads; branding needs branding.manage", async () => {
    await expect(startUpload(deps, cashier, "menu", { contentType: "image/jpeg", byteSize: 1000 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(startUpload(deps, cashier, "branding", { contentType: "image/jpeg", byteSize: 1000 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("another business can't finish, view or attach an asset", async () => {
    const ready = await finishUpload(deps, cafe, (await upload(cafe, await photo())).assetId);
    await expect(finishUpload(deps, grill, ready.assetId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await viewUrls(deps, grill, [ready.assetId])).size).toBe(0);
    await expect(saveMenuItem(deps.router, grill, null, {
      categoryId: "00000000-0000-4000-f000-0000000000a3", name: "Stolen Photo", description: "", basePriceMinor: 100,
      published: false, available: true, variants: [], modifierGroupIds: [], imageAssetId: ready.assetId,
    })).rejects.toMatchObject({ fields: { imageAssetId: "Upload the photo again." } });
  });

  it("a pending or rejected asset can't be attached", async () => {
    const pending = await startUpload(deps, cafe, "menu", { contentType: "image/jpeg", byteSize: 1000 });
    await expect(saveMenuItem(deps.router, cafe, null, {
      categoryId: category, name: "Not Yet", description: "", basePriceMinor: 100, published: false, available: true,
      variants: [], modifierGroupIds: [], imageAssetId: pending.assetId,
    })).rejects.toMatchObject({ fields: { imageAssetId: "Upload the photo again." } });
    expect((await viewUrls(deps, cafe, [pending.assetId])).size).toBe(0);
  });

  it("the database refuses another business's asset on an item, and keys outside the tenant", async () => {
    const ready = await finishUpload(deps, cafe, (await upload(cafe, await photo())).assetId);
    const asGrill = (sql: string, values: unknown[]) =>
      deps.router.poolFor(grill).connect().then(async (db) => {
        try {
          await db.query("begin");
          await db.query("select set_config('app.tenant_id', $1, true)", [GRILL]);
          return await db.query(sql, values);
        } finally {
          await db.query("rollback");
          db.release();
        }
      });
    await expect(asGrill("update app.menu_items set image_asset_id = $1 where tenant_id = $2", [ready.assetId, GRILL]))
      .rejects.toThrow(/foreign key/);
    await expect(asGrill(
      `insert into app.media_assets (tenant_id, purpose, upload_key, created_by, upload_expires_at)
       values ($1, 'menu', $2, $1, now())`,
      [GRILL, `tenants/${CAFE}/uploads/00000000-0000-4000-8000-000000000001`],
    )).rejects.toThrow(/check constraint/);
    await expect(asGrill("delete from app.media_assets", [])).rejects.toThrow(/permission denied/);
  });
});

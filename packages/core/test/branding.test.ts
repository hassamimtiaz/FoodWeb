// Branding draft/publish and contact details (spec 7.4, 12.3; M3 BRAND-001) as the runtime
// roles. Writes go to Test Cafe, which starts with no stored branding; logo files created here
// are removed at the end.
import { execFileSync } from "node:child_process";
import pg from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDeploymentRouter, createS3Storage, finishUpload, getBranding, getContactDetails, publishBranding, requireTenantAccess,
  resolvePrincipal, saveBrandingDraft, saveContactDetails, startUpload, type BrandingDraftInput, type MediaDeps, type TenantContext,
} from "../src";
import { tenantTransaction } from "../src/db";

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
const router = deps.router;
const CAFE = "00000000-0000-4000-a000-00000000000c";
const GRILL = "00000000-0000-4000-a000-00000000000a";

let cafe: TenantContext;
let grill: TenantContext;
let cashier: TenantContext; // Test Grill's cashier: no branding.manage
beforeAll(async () => {
  const sign = (n: string, email: string) =>
    resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${n}`, email });
  cafe = await requireTenantAccess(platform, await sign("10", "owner.cafe@example.test"), CAFE);
  grill = await requireTenantAccess(platform, await sign("02", "owner.grill@example.test"), GRILL);
  cashier = await requireTenantAccess(platform, await sign("06", "cashier.grill@example.test"), GRILL);
});
afterAll(async () => {
  const { rows } = await owner.query(
    `select upload_key, storage_key from app.media_assets where tenant_id = any($1) and purpose = 'branding'`, [[CAFE, GRILL]],
  );
  await Promise.all(rows.flatMap((r) => [r.upload_key, r.storage_key]).filter(Boolean).map((k) => storage.remove(k).catch(() => undefined)));
  await Promise.all([platform.end(), app.end(), owner.end()]);
});

const theme = (over: Partial<BrandingDraftInput> = {}): BrandingDraftInput => ({
  brandName: "Cafe Test Brand", tagline: "Fake coffee", template: "modern", primaryColor: "#E3A008",
  secondaryColor: "#111111", backgroundColor: "#FFFFFF", font: "poppins", radius: "large", logoAssetId: null, ...over,
});

/** A checked logo upload, like the browser does it. */
async function logo(ctx: TenantContext): Promise<string> {
  const body = await sharp({ create: { width: 240, height: 80, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
  const intent = await startUpload(deps, ctx, "branding", { contentType: "image/png", byteSize: body.length });
  const put = await fetch(intent.uploadUrl, { method: "PUT", body: new Uint8Array(body), headers: { "Content-Type": "image/png" } });
  expect(put.status).toBe(200);
  return (await finishUpload(deps, ctx, intent.assetId)).assetId;
}

/** A ready asset row with no file behind it (enough for ownership checks). */
async function fakeAsset(tenantId: string, purpose: "menu" | "branding", status: "ready" | "pending" = "ready"): Promise<string> {
  const id = crypto.randomUUID();
  const ready = status === "ready";
  await owner.query(
    `insert into app.media_assets (tenant_id, id, purpose, status, upload_key, storage_key, content_type, byte_size, width, height,
                                   checksum_sha256, created_by, upload_expires_at, ready_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $8, $8, $9, $1, now() + interval '1 minute', $10)`,
    [tenantId, id, purpose, status, `tenants/${tenantId}/uploads/${id}`, ready ? `tenants/${tenantId}/${purpose}/${id}.webp` : null,
     ready ? "image/webp" : null, ready ? 100 : null, ready ? "a".repeat(64) : null, ready ? new Date() : null],
  );
  return id;
}

/** A ready branding image of a given size, with no file behind it. */
async function fakeImage(tenantId: string, width: number, height: number): Promise<string> {
  const id = await fakeAsset(tenantId, "branding");
  await owner.query("update app.media_assets set width = $2, height = $3 where id = $1", [id, width, height]);
  return id;
}

const fields = (p: Promise<unknown>) => p.then(() => ({}), (e) => e.fields ?? { message: e.message });

describe("branding draft and publish", () => {
  it("starts from defaults named after the business, with nothing published", async () => {
    expect(await getBranding(router, cafe)).toMatchObject({
      draft: { brandName: "Test Cafe", template: "modern", font: "inter", radius: "medium" },
      draftLogoAssetId: null, draftRevision: 0, published: null, hasUnpublishedChanges: true,
    });
  });

  it("refuses an invalid draft with a message per field", async () => {
    expect(await fields(saveBrandingDraft(router, cafe, theme({ secondaryColor: "#F5F5F5" }), 0))).toEqual({
      secondaryColor: expect.stringMatching(/hard to read/),
    });
    expect(await fields(saveBrandingDraft(router, cafe, theme({ font: "Comic Sans", primaryColor: "red" }), 0))).toEqual({
      font: "Choose a font from the list.", primaryColor: "Enter a colour like #E3A008.",
    });
    expect(await fields(saveBrandingDraft(router, cafe, theme({ logoAssetId: "not-a-uuid" }), 0))).toEqual({
      logo: "Upload the logo again.",
    });
  });

  it("saves drafts with revisions; a save from an old revision is refused", async () => {
    expect(await saveBrandingDraft(router, cafe, theme(), 0)).toEqual({ draftRevision: 1 });
    // Someone else, still on "no draft yet", saves too: refused, not overwritten.
    await expect(saveBrandingDraft(router, cafe, theme({ brandName: "Other" }), 0)).rejects.toThrow(/Someone else changed the branding/);
    expect(await saveBrandingDraft(router, cafe, theme({ tagline: "Second" }), 1)).toEqual({ draftRevision: 2 });
    await expect(saveBrandingDraft(router, cafe, theme({ tagline: "Stale" }), 1)).rejects.toThrow(/Reload the page/);

    const b = await getBranding(router, cafe);
    expect(b).toMatchObject({ draftRevision: 2, published: null, hasUnpublishedChanges: true });
    expect(b.draft).toEqual({ ...theme({ tagline: "Second" }), logoAssetId: undefined, schemaVersion: 1 });
  });

  it("two saves from the same revision at once: exactly one wins", async () => {
    const { draftRevision } = await getBranding(router, cafe);
    const results = await Promise.allSettled([
      saveBrandingDraft(router, cafe, theme({ tagline: "Left" }), draftRevision),
      saveBrandingDraft(router, cafe, theme({ tagline: "Right" }), draftRevision),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await getBranding(router, cafe)).draftRevision).toBe(draftRevision + 1);
  });

  it("publishes the reviewed revision only; publishing again is harmless", async () => {
    const { draftRevision } = await getBranding(router, cafe);
    await expect(publishBranding(router, cafe, draftRevision - 1)).rejects.toThrow(/Someone else changed the branding/);
    await expect(publishBranding(router, cafe, 0)).rejects.toThrow("Save the draft before publishing.");

    const first = await publishBranding(router, cafe, draftRevision);
    expect(first.publishedRevision).toBe(draftRevision);
    const again = await publishBranding(router, cafe, draftRevision);
    expect(again.publishedRevision).toBe(draftRevision);

    const b = await getBranding(router, cafe);
    expect(b.hasUnpublishedChanges).toBe(false);
    expect(b.published?.theme).toEqual(b.draft);
    const { rows: [row] } = await owner.query("select published_by from app.branding where tenant_id = $1", [CAFE]);
    expect(row.published_by).toBe(cafe.actorId);
  });

  it("a draft change shows as unpublished until published; the published version stays as it was", async () => {
    const before = await getBranding(router, cafe);
    const { draftRevision } = await saveBrandingDraft(router, cafe, { ...before.draft, logoAssetId: null, primaryColor: "#0F766E" }, before.draftRevision);
    const changed = await getBranding(router, cafe);
    expect(changed.hasUnpublishedChanges).toBe(true);
    expect(changed.published?.theme.primaryColor).toBe(before.published?.theme.primaryColor);

    // Saving it back to exactly what is published clears the badge, even at a new revision.
    await saveBrandingDraft(router, cafe, { ...before.draft, logoAssetId: null }, draftRevision);
    expect((await getBranding(router, cafe)).hasUnpublishedChanges).toBe(false);
  });

  it("accepts only a checked logo of this business", async () => {
    const own = await logo(cafe);
    const { draftRevision } = await getBranding(router, cafe);
    const saved = await saveBrandingDraft(router, cafe, theme({ logoAssetId: own }), draftRevision);
    expect((await getBranding(router, cafe)).draftLogoAssetId).toBe(own);

    const refused = { logo: "Upload the logo again." };
    // A menu photo, a logo still being checked, and another business's logo.
    for (const id of [await fakeAsset(CAFE, "menu"), await fakeAsset(CAFE, "branding", "pending"), await fakeAsset(GRILL, "branding")]) {
      expect(await fields(saveBrandingDraft(router, cafe, theme({ logoAssetId: id }), saved.draftRevision))).toEqual(refused);
    }

    await publishBranding(router, cafe, saved.draftRevision);
    expect((await getBranding(router, cafe)).published?.logoAssetId).toBe(own);
  });

  it("accepts only a wide, checked cover photo of this business, published with the rest", async () => {
    const cover = await fakeImage(CAFE, 1200, 600);
    const start = await getBranding(router, cafe);
    const saved = await saveBrandingDraft(router, cafe, theme({ coverAssetId: cover }), start.draftRevision);
    const draft = await getBranding(router, cafe);
    expect(draft.draftCoverAssetId).toBe(cover);
    expect(draft.hasUnpublishedChanges).toBe(true);

    // Too narrow, taller than wide, exactly square: refused with the size rule.
    const tooSmall = { cover: "Use a wide photo, at least 800 pixels across." };
    for (const [w, h] of [[640, 320], [900, 1200], [1000, 1000]] as const) {
      expect(await fields(saveBrandingDraft(router, cafe, theme({ coverAssetId: await fakeImage(CAFE, w, h) }), saved.draftRevision))).toEqual(tooSmall);
    }
    // Not a usable branding image of this business.
    const again = { cover: "Upload the cover photo again." };
    for (const id of [await fakeAsset(CAFE, "menu"), await fakeAsset(CAFE, "branding", "pending"), await fakeImage(GRILL, 1200, 600), "not-a-uuid"]) {
      expect(await fields(saveBrandingDraft(router, cafe, theme({ coverAssetId: id }), saved.draftRevision))).toEqual(again);
    }

    await publishBranding(router, cafe, saved.draftRevision);
    const published = await getBranding(router, cafe);
    expect(published.published?.coverAssetId).toBe(cover);
    expect(published.hasUnpublishedChanges).toBe(false);

    // Removing the cover is a change until published; the published cover stays meanwhile.
    const removed = await saveBrandingDraft(router, cafe, theme({ coverAssetId: null }), saved.draftRevision);
    const after = await getBranding(router, cafe);
    expect(after).toMatchObject({ draftCoverAssetId: null, hasUnpublishedChanges: true, published: { coverAssetId: cover } });
    await publishBranding(router, cafe, removed.draftRevision);
    expect((await getBranding(router, cafe)).published?.coverAssetId).toBeNull();
  });

  it("the database refuses another business's cover photo even without the service's check", async () => {
    const grillCover = await fakeImage(GRILL, 1200, 600);
    for (const column of ["draft_cover_asset_id", "published_cover_asset_id"]) {
      await expect(tenantTransaction(app, { tenantId: CAFE }, (db) =>
        db.query(`update app.branding set ${column} = $1 where tenant_id = $2`, [grillCover, CAFE]),
      )).rejects.toThrow(/foreign key/);
    }
  });

  it("the database refuses another business's logo even without the service's check", async () => {
    const grillLogo = await fakeAsset(GRILL, "branding");
    await expect(tenantTransaction(app, { tenantId: CAFE }, (db) =>
      db.query("update app.branding set draft_logo_asset_id = $1 where tenant_id = $2", [grillLogo, CAFE]),
    )).rejects.toThrow(/foreign key/);
  });

  it("staff without branding.manage can't read, save, publish or upload logos", async () => {
    await expect(getBranding(router, cashier)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(saveBrandingDraft(router, cashier, theme(), 0)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(publishBranding(router, cashier, 1)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(startUpload(deps, cashier, "branding", { contentType: "image/png", byteSize: 100 })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("each business sees only its own branding", async () => {
    // Test Grill has no stored branding: defaults with its own name, not Test Cafe's draft.
    expect(await getBranding(router, grill)).toMatchObject({ draft: { brandName: "Test Grill" }, draftRevision: 0, published: null });
  });
});

describe("contact details", () => {
  it("saves, tidies and reads them back; empty fields are not shown", async () => {
    const saved = await saveContactDetails(router, cafe, {
      phone: " +92 300 1234567 ", whatsapp: "", email: "Orders@Cafe.Example.test", address: "1 Fake Street\r\nTest Town",
    });
    expect(saved).toEqual({
      phone: "+92 300 1234567", whatsapp: null, email: "orders@cafe.example.test", address: "1 Fake Street\nTest Town",
      instagram: null, facebook: null, tiktok: null,
    });
    expect(await getContactDetails(router, cafe)).toEqual(saved);
  });

  it("refuses invalid details with a message per field", async () => {
    expect(await fields(saveContactDetails(router, cafe, {
      phone: "call me", whatsapp: "12345", email: "not-an-email", address: "Bad\u0000address",
    }))).toEqual({
      phone: "Enter a phone number like +92 300 1234567.",
      whatsapp: "Enter a phone number like +92 300 1234567.",
      email: "Enter an email address like orders@example.com.",
      address: "Remove special characters from the address.",
    });
  });

  it("needs the country code on a WhatsApp number, for the WhatsApp link", async () => {
    expect(await fields(saveContactDetails(router, cafe, { phone: "", whatsapp: "0300 1234567", email: "", address: "" })))
      .toEqual({ whatsapp: "Include the country code, like +92 300 1234567." });
    expect(await saveContactDetails(router, cafe, { phone: "", whatsapp: "0092 300 1234567", email: "", address: "" }))
      .toMatchObject({ whatsapp: "0092 300 1234567" });
  });

  it("staff without branding.manage can't read or change them", async () => {
    await expect(getContactDetails(router, cashier)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(saveContactDetails(router, cashier, { phone: "", whatsapp: "", email: "", address: "" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

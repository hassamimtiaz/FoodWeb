// Promo banners for the storefront carousel (ADR-025, slice 2). Each is a wide photo (a checked
// branding upload), an optional headline and line of text, and an optional button that opens a
// menu item or jumps to a category of the same business. Live as soon as saved; at most
// MAX_BANNERS per business. `branding.manage` (owner, admin) reads and changes them.
import { z } from "zod";
import { MIN_COVER_WIDTH } from "../branding/theme";
import { invalid, parse, UUID, type Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";

export const MAX_BANNERS = 5;
export const MAX_BANNER_HEADLINE = 60;
export const MAX_BANNER_BODY = 120;
export const MAX_BANNER_BUTTON = 24;

export type BannerLinkType = "none" | "item" | "category";
export type AdminBanner = {
  id: string;
  imageAssetId: string;
  headline: string | null;
  body: string | null;
  buttonText: string | null;
  linkType: BannerLinkType;
  /** The linked item's or category's id, or null. */
  linkId: string | null;
  active: boolean;
};
export type BannerInput = {
  imageAssetId: string;
  headline: string;
  body: string;
  buttonText: string;
  linkType: BannerLinkType;
  linkId: string;
  active: boolean;
};

// eslint-disable-next-line no-control-regex
const oneLine = (v: string) => !/[\u0000-\u001F\u007F]/.test(v);
const text = (max: number) =>
  z.string().trim().max(max, `Use at most ${max} characters.`).refine(oneLine, "Keep it to one line.");

const schema = z
  .object({
    imageAssetId: z.string().refine((v) => UUID.test(v), "Upload a banner photo."),
    headline: text(MAX_BANNER_HEADLINE),
    body: text(MAX_BANNER_BODY),
    buttonText: text(MAX_BANNER_BUTTON),
    linkType: z.enum(["none", "item", "category"], "Choose where the button goes."),
    linkId: z.string().trim(),
    active: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.linkType === "none") {
      if (v.buttonText) ctx.addIssue({ code: "custom", path: ["buttonText"], message: "Choose where the button goes, or leave this empty." });
      return;
    }
    if (!UUID.test(v.linkId)) {
      ctx.addIssue({ code: "custom", path: ["linkId"], message: v.linkType === "item" ? "Choose a menu item." : "Choose a category." });
    }
    if (!v.buttonText) ctx.addIssue({ code: "custom", path: ["buttonText"], message: "Enter the button's text, like Order now." });
  });

const orNull = (v: string) => (v === "" ? null : v);
const notFound = () => new AppError("NOT_FOUND", "That banner no longer exists.");

function manage<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "branding.manage");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}

const COLUMNS = `id, image_asset_id, headline, body, button_text, link_item_id, link_category_id, active`;
type Row = {
  id: string; image_asset_id: string; headline: string | null; body: string | null; button_text: string | null;
  link_item_id: string | null; link_category_id: string | null; active: boolean;
};
const toBanner = (r: Row): AdminBanner => ({
  id: r.id,
  imageAssetId: r.image_asset_id,
  headline: r.headline,
  body: r.body,
  buttonText: r.button_text,
  linkType: r.link_item_id ? "item" : r.link_category_id ? "category" : "none",
  linkId: r.link_item_id ?? r.link_category_id,
  active: r.active,
});

async function readAll(db: Db, tenantId: string): Promise<AdminBanner[]> {
  const { rows } = await db.query<Row>(
    `select ${COLUMNS} from app.storefront_banners where tenant_id = $1 order by sort_order, created_at`, [tenantId],
  );
  return rows.map(toBanner);
}

/** Serialises banner changes for one business, so the limit and order hold with two saves at once. */
async function lockBusiness(db: Db, tenantId: string) {
  const { rowCount } = await db.query("select 1 from app.business_settings where tenant_id = $1 for update", [tenantId]);
  if (!rowCount) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
}

/** Numbers the banners 0, 1, 2... in their current order (`ids` gives a new order when set). */
async function renumber(db: Db, tenantId: string, ids?: string[]) {
  const order = ids ?? (await readAll(db, tenantId)).map((b) => b.id);
  for (const [i, id] of order.entries()) {
    await db.query(
      "update app.storefront_banners set sort_order = $3 where tenant_id = $1 and id = $2 and sort_order <> $3",
      [tenantId, id, i],
    );
  }
}

async function checkInput(db: Db, tenantId: string, input: BannerInput) {
  const v = parse(schema, input);
  // The photo: a checked branding upload of this business, wide like a banner.
  const image = (await db.query<{ width: number; height: number }>(
    "select width, height from app.media_assets where tenant_id = $1 and id = $2 and purpose = 'branding' and status = 'ready'",
    [tenantId, v.imageAssetId],
  )).rows[0];
  if (!image) throw invalid({ imageAssetId: "Upload the banner photo again." });
  if (image.width < MIN_COVER_WIDTH || image.width <= image.height) {
    throw invalid({ imageAssetId: `Use a wide photo, at least ${MIN_COVER_WIDTH} pixels across.` });
  }
  // The link: a live item or category of this business.
  if (v.linkType !== "none") {
    const table = v.linkType === "item" ? "menu_items" : "categories";
    const found = await db.query(
      `select 1 from app.${table} where tenant_id = $1 and id = $2 and archived_at is null for share`, [tenantId, v.linkId],
    );
    if (!found.rowCount) throw invalid({ linkId: v.linkType === "item" ? "Choose a menu item." : "Choose a category." });
  }
  return {
    imageAssetId: v.imageAssetId,
    headline: orNull(v.headline),
    body: orNull(v.body),
    buttonText: v.linkType === "none" ? null : v.buttonText,
    itemId: v.linkType === "item" ? v.linkId : null,
    categoryId: v.linkType === "category" ? v.linkId : null,
    active: v.active,
  };
}

export async function listBanners(router: DeploymentRouter, ctx: TenantContext): Promise<AdminBanner[]> {
  return manage(router, ctx, (db) => readAll(db, ctx.tenantId));
}

export async function createBanner(router: DeploymentRouter, ctx: TenantContext, input: BannerInput): Promise<AdminBanner> {
  requirePermission(ctx, "branding.manage");
  return manage(router, ctx, async (db) => {
    await lockBusiness(db, ctx.tenantId);
    const count = (await db.query<{ n: number }>(
      "select count(*)::int as n from app.storefront_banners where tenant_id = $1", [ctx.tenantId],
    )).rows[0]?.n ?? 0;
    if (count >= MAX_BANNERS) {
      throw new AppError("VALIDATION_FAILED", `You can have up to ${MAX_BANNERS} banners. Delete one first.`, {
        form: `You can have up to ${MAX_BANNERS} banners. Delete one first.`,
      });
    }
    const v = await checkInput(db, ctx.tenantId, input);
    const { rows: [row] } = await db.query<Row>(
      `insert into app.storefront_banners
         (tenant_id, image_asset_id, headline, body, button_text, link_item_id, link_category_id, active, sort_order)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9) returning ${COLUMNS}`,
      [ctx.tenantId, v.imageAssetId, v.headline, v.body, v.buttonText, v.itemId, v.categoryId, v.active, count],
    );
    if (!row) throw new Error("The banner insert returned no row.");
    return toBanner(row);
  });
}

export async function updateBanner(
  router: DeploymentRouter, ctx: TenantContext, bannerId: string, input: BannerInput,
): Promise<AdminBanner> {
  requirePermission(ctx, "branding.manage");
  if (!UUID.test(bannerId)) throw notFound();
  return manage(router, ctx, async (db) => {
    const v = await checkInput(db, ctx.tenantId, input);
    const { rows: [row] } = await db.query<Row>(
      `update app.storefront_banners
          set image_asset_id = $3, headline = $4, body = $5, button_text = $6, link_item_id = $7,
              link_category_id = $8, active = $9, updated_at = now()
        where tenant_id = $1 and id = $2 returning ${COLUMNS}`,
      [ctx.tenantId, bannerId, v.imageAssetId, v.headline, v.body, v.buttonText, v.itemId, v.categoryId, v.active],
    );
    if (!row) throw notFound();
    return toBanner(row);
  });
}

/** Switches a banner on or off without changing anything else. */
export async function setBannerActive(router: DeploymentRouter, ctx: TenantContext, bannerId: string, active: boolean): Promise<void> {
  requirePermission(ctx, "branding.manage");
  if (!UUID.test(bannerId) || typeof active !== "boolean") throw notFound();
  await manage(router, ctx, async (db) => {
    const { rowCount } = await db.query(
      "update app.storefront_banners set active = $3, updated_at = now() where tenant_id = $1 and id = $2",
      [ctx.tenantId, bannerId, active],
    );
    if (!rowCount) throw notFound();
  });
}

export async function deleteBanner(router: DeploymentRouter, ctx: TenantContext, bannerId: string): Promise<void> {
  requirePermission(ctx, "branding.manage");
  if (!UUID.test(bannerId)) throw notFound();
  await manage(router, ctx, async (db) => {
    await lockBusiness(db, ctx.tenantId);
    const { rowCount } = await db.query("delete from app.storefront_banners where tenant_id = $1 and id = $2", [ctx.tenantId, bannerId]);
    if (!rowCount) throw notFound();
    await renumber(db, ctx.tenantId);
  });
}

/** Moves a banner one place earlier or later in the carousel. At either end, nothing changes. */
export async function moveBanner(
  router: DeploymentRouter, ctx: TenantContext, bannerId: string, direction: "up" | "down",
): Promise<void> {
  requirePermission(ctx, "branding.manage");
  if (!UUID.test(bannerId) || (direction !== "up" && direction !== "down")) throw notFound();
  await manage(router, ctx, async (db) => {
    await lockBusiness(db, ctx.tenantId);
    const ids = (await readAll(db, ctx.tenantId)).map((b) => b.id);
    const at = ids.indexOf(bannerId);
    if (at < 0) throw notFound();
    const to = direction === "up" ? at - 1 : at + 1;
    if (to < 0 || to >= ids.length) return;
    const moved = ids[at] as string;
    ids[at] = ids[to] as string;
    ids[to] = moved;
    await renumber(db, ctx.tenantId, ids);
  });
}

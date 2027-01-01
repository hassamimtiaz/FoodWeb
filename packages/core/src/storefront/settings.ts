// Storefront settings (ADR-025): the offer bar above the header, the category suggested in the
// cart, and which home sections show. Saved straight away, like other business settings;
// `branding.manage` (owner, admin) reads and changes them. Social links live with the contact
// details (business/contact.ts).
import { z } from "zod";
import { invalid, parse, UUID, type Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";

export const MAX_ANNOUNCEMENT = 140;

export type StorefrontSettings = {
  /** One line above the header, or null for none. */
  announcementText: string | null;
  /** The category the offer bar links to, or null. */
  announcementCategoryId: string | null;
  /** The category whose items are suggested in the cart, or null for no suggestions. */
  suggestionCategoryId: string | null;
  showFeatured: boolean;
  showDeals: boolean;
  showReorder: boolean;
};
export type StorefrontSettingsInput = {
  announcementText: string;
  announcementCategoryId: string;
  suggestionCategoryId: string;
  showFeatured: boolean;
  showDeals: boolean;
  showReorder: boolean;
};

const category = (message: string) => z.string().trim().refine((v) => v === "" || UUID.test(v), message);
const schema = z.object({
  announcementText: z
    .string()
    .trim()
    .max(MAX_ANNOUNCEMENT, `Use at most ${MAX_ANNOUNCEMENT} characters.`)
    // One line: no line breaks or other control characters.
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u001F\u007F]/.test(v), "Keep it to one line."),
  announcementCategoryId: category("Choose a category."),
  suggestionCategoryId: category("Choose a category."),
  showFeatured: z.boolean(),
  showDeals: z.boolean(),
  showReorder: z.boolean(),
});

const orNull = (v: string) => (v === "" ? null : v);

function manage<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "branding.manage");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}

export async function getStorefrontSettings(router: DeploymentRouter, ctx: TenantContext): Promise<StorefrontSettings> {
  const row = await manage(router, ctx, async (db) =>
    (await db.query<StorefrontSettings>(
      `select announcement_text as "announcementText", announcement_category_id as "announcementCategoryId",
              suggestion_category_id as "suggestionCategoryId", show_featured as "showFeatured",
              show_deals as "showDeals", show_reorder as "showReorder"
         from app.business_settings where tenant_id = $1`,
      [ctx.tenantId],
    )).rows[0],
  );
  if (!row) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
  return row;
}

export async function saveStorefrontSettings(
  router: DeploymentRouter, ctx: TenantContext, input: StorefrontSettingsInput,
): Promise<StorefrontSettings> {
  requirePermission(ctx, "branding.manage");
  const v = parse(schema, input);
  const settings: StorefrontSettings = {
    announcementText: orNull(v.announcementText),
    announcementCategoryId: orNull(v.announcementCategoryId),
    suggestionCategoryId: orNull(v.suggestionCategoryId),
    showFeatured: v.showFeatured,
    showDeals: v.showDeals,
    showReorder: v.showReorder,
  };
  return manage(router, ctx, async (db) => {
    // Chosen categories must be live categories of this business (the composite FKs would also
    // refuse another business's; this gives a field message and refuses archived ones).
    for (const field of ["announcementCategoryId", "suggestionCategoryId"] as const) {
      const id = settings[field];
      if (id === null) continue;
      const found = await db.query(
        "select 1 from app.categories where tenant_id = $1 and id = $2 and archived_at is null for share",
        [ctx.tenantId, id],
      );
      if (found.rowCount === 0) throw invalid({ [field]: "Choose a category." });
    }
    const updated = await db.query(
      `update app.business_settings
          set announcement_text = $2, announcement_category_id = $3, suggestion_category_id = $4,
              show_featured = $5, show_deals = $6, show_reorder = $7, updated_at = now()
        where tenant_id = $1`,
      [ctx.tenantId, settings.announcementText, settings.announcementCategoryId, settings.suggestionCategoryId,
       settings.showFeatured, settings.showDeals, settings.showReorder],
    );
    if (!updated.rowCount) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
    return settings;
  });
}

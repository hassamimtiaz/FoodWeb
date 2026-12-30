// Business branding for restaurant staff (spec 7.4, 12.3 /branding/draft and /publish; M3
// BRAND-001). Staff save a draft; publishing copies the reviewed draft into the published
// columns, which are all a storefront ever reads. Both need `branding.manage` (owner, admin).
//
// Two people editing at once: every save and publish names the draft revision it started
// from and is refused if the draft has moved on, so nobody overwrites or publishes changes
// they haven't seen.
import { parse, UUID, type Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import { defaultTheme, MIN_COVER_WIDTH, themeSchema, type Theme, type ThemeInput } from "./theme";

export type AdminBranding = {
  draft: Theme;
  draftLogoAssetId: string | null;
  draftCoverAssetId: string | null;
  /** 0 until the first save (a new business may not have a stored draft yet). */
  draftRevision: number;
  published: { theme: Theme; logoAssetId: string | null; coverAssetId: string | null; revision: number; publishedAt: Date } | null;
  /** The draft differs from what is published (or nothing is published yet). */
  hasUnpublishedChanges: boolean;
};

export type BrandingDraftInput = ThemeInput & { logoAssetId: string | null; coverAssetId?: string | null };


const stale = () =>
  new AppError("VALIDATION_FAILED", "Someone else changed the branding while you were editing. Reload the page to see their changes.");

type Row = {
  draft_json: unknown;
  draft_logo_asset_id: string | null;
  draft_cover_asset_id: string | null;
  draft_revision: number;
  published_json: unknown;
  published_logo_asset_id: string | null;
  published_cover_asset_id: string | null;
  published_revision: number | null;
  published_at: Date | null;
  changed: boolean;
};

/** Reads stored JSON back; anything that no longer passes today's rules falls back to defaults. */
function storedTheme(json: unknown, businessName: string): Theme {
  const parsed = themeSchema.safeParse(json);
  return parsed.success ? parsed.data : defaultTheme(businessName);
}

function manage<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "branding.manage");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}

export async function getBranding(router: DeploymentRouter, ctx: TenantContext): Promise<AdminBranding> {
  const row = await manage(router, ctx, async (db) =>
    (await db.query<Row>(
      `select draft_json, draft_logo_asset_id, draft_cover_asset_id, draft_revision, published_json,
              published_logo_asset_id, published_cover_asset_id, published_revision, published_at,
              (published_json is distinct from draft_json
               or published_logo_asset_id is distinct from draft_logo_asset_id
               or published_cover_asset_id is distinct from draft_cover_asset_id) as changed
         from app.branding where tenant_id = $1`,
      [ctx.tenantId],
    )).rows[0],
  );
  if (!row) {
    return { draft: defaultTheme(ctx.name), draftLogoAssetId: null, draftCoverAssetId: null, draftRevision: 0, published: null, hasUnpublishedChanges: true };
  }
  return {
    draft: storedTheme(row.draft_json, ctx.name),
    draftLogoAssetId: row.draft_logo_asset_id,
    draftCoverAssetId: row.draft_cover_asset_id,
    draftRevision: row.draft_revision,
    published: row.published_json && row.published_revision && row.published_at
      ? {
          theme: storedTheme(row.published_json, ctx.name),
          logoAssetId: row.published_logo_asset_id,
          coverAssetId: row.published_cover_asset_id,
          revision: row.published_revision,
          publishedAt: row.published_at,
        }
      : null,
    hasUnpublishedChanges: row.changed,
  };
}

/** The logo must be a checked logo upload of this business. */
async function requireLogo(db: Db, ctx: TenantContext, assetId: string, field = "logo"): Promise<void> {
  const { rowCount } = await db.query(
    `select 1 from app.media_assets where tenant_id = $1 and id = $2 and purpose = 'branding' and status = 'ready'`,
    [ctx.tenantId, assetId],
  );
  if (!rowCount) throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", { [field]: "Upload the logo again." });
}

/** The cover must be a checked branding upload of this business, wide enough for a banner. */
async function requireCover(db: Db, ctx: TenantContext, assetId: string): Promise<void> {
  const row = (await db.query<{ width: number; height: number }>(
    `select width, height from app.media_assets where tenant_id = $1 and id = $2 and purpose = 'branding' and status = 'ready'`,
    [ctx.tenantId, assetId],
  )).rows[0];
  if (!row) throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", { cover: "Upload the cover photo again." });
  if (row.width < MIN_COVER_WIDTH || row.width <= row.height) {
    throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", {
      cover: `Use a wide photo, at least ${MIN_COVER_WIDTH} pixels across.`,
    });
  }
}

/** Saves the draft. Returns the new draft revision. */
export async function saveBrandingDraft(
  router: DeploymentRouter, ctx: TenantContext, input: BrandingDraftInput, expectedRevision: number,
): Promise<{ draftRevision: number }> {
  requirePermission(ctx, "branding.manage");
  const { logoAssetId, coverAssetId = null, ...themeInput } = input;
  const theme = parse(themeSchema, themeInput);
  if (logoAssetId !== null && (typeof logoAssetId !== "string" || !UUID.test(logoAssetId))) {
    throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", { logo: "Upload the logo again." });
  }
  if (coverAssetId !== null && (typeof coverAssetId !== "string" || !UUID.test(coverAssetId))) {
    throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", { cover: "Upload the cover photo again." });
  }
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw stale();
  const extra = { logoAssetId, coverAssetId, expectedRevision };

  return manage(router, ctx, async (db) => {
    if (extra.logoAssetId) await requireLogo(db, ctx, extra.logoAssetId);
    if (extra.coverAssetId) await requireCover(db, ctx, extra.coverAssetId);
    const json = JSON.stringify(theme);
    const { rows } = extra.expectedRevision === 0
      // First save for a business without a stored draft. A parallel first save wins once.
      ? await db.query<{ draft_revision: number }>(
          `insert into app.branding (tenant_id, draft_json, draft_logo_asset_id, draft_cover_asset_id, updated_by)
           values ($1, $2, $3, $4, $5) on conflict (tenant_id) do nothing returning draft_revision`,
          [ctx.tenantId, json, extra.logoAssetId, extra.coverAssetId, ctx.actorId],
        )
      : await db.query<{ draft_revision: number }>(
          `update app.branding
              set draft_json = $3, draft_logo_asset_id = $4, draft_cover_asset_id = $5,
                  draft_revision = draft_revision + 1, updated_by = $6, updated_at = now()
            where tenant_id = $1 and draft_revision = $2
            returning draft_revision`,
          [ctx.tenantId, extra.expectedRevision, json, extra.logoAssetId, extra.coverAssetId, ctx.actorId],
        );
    if (!rows[0]) throw stale();
    return { draftRevision: rows[0].draft_revision };
  });
}

/**
 * Publishes the draft revision the person reviewed. Safe to repeat. Customers see it once the
 * storefront is live (the storefront itself is published separately, spec 8.3).
 */
export async function publishBranding(
  router: DeploymentRouter, ctx: TenantContext, expectedRevision: number,
): Promise<{ publishedRevision: number; publishedAt: Date }> {
  requirePermission(ctx, "branding.manage");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
    throw new AppError("VALIDATION_FAILED", "Save the draft before publishing.");
  }
  return manage(router, ctx, async (db) => {
    const row = (await db.query<{
      draft_json: unknown; draft_logo_asset_id: string | null; draft_cover_asset_id: string | null; draft_revision: number;
    }>(
      `select draft_json, draft_logo_asset_id, draft_cover_asset_id, draft_revision
         from app.branding where tenant_id = $1 for update`,
      [ctx.tenantId],
    )).rows[0];
    if (!row || row.draft_revision !== expectedRevision) throw stale();
    // Today's rules, not the ones in force when the draft was saved.
    if (!themeSchema.safeParse(row.draft_json).success) {
      throw new AppError("VALIDATION_FAILED", "The draft doesn't meet the branding rules. Open it, fix the highlighted fields and save.");
    }
    if (row.draft_logo_asset_id) await requireLogo(db, ctx, row.draft_logo_asset_id);
    if (row.draft_cover_asset_id) await requireCover(db, ctx, row.draft_cover_asset_id);
    const { rows } = await db.query<{ published_at: Date }>(
      `update app.branding
          set published_json = draft_json, published_logo_asset_id = draft_logo_asset_id,
              published_cover_asset_id = draft_cover_asset_id,
              published_revision = draft_revision, published_at = now(), published_by = $2
        where tenant_id = $1
        returning published_at`,
      [ctx.tenantId, ctx.actorId],
    );
    return { publishedRevision: row.draft_revision, publishedAt: rows[0]!.published_at };
  });
}

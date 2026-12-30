// Public storefront (spec 7.3, 9.2, 11.1, 13.3; M3 DOM-001, CAT-002, FE-001).
// 1. resolveSite: the request's host -> an active, verified domain in the platform registry.
// 2. getStorefront: the restaurant's published branding, branches and menu as an explicit
//    public read model. Drafts, archived rows, disabled sizes/options and staff-only fields
//    never leave here.
// 3. publicImageUrl: a short-lived link for an image customers may see.
// previewStorefront gives signed-in staff the same view with the *draft* branding.
import type pg from "pg";
import { defaultTheme, themeSchema, type Theme } from "../branding/theme";
import type { Closure, Slot, Weekday } from "../branches/schedule";
import type { Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { requirePermission, type TenantContext } from "../identity/access";
import type { MediaDeps } from "../media/media";
import { normalizeHost } from "../tenancy/host";

export type SiteStatus = "active" | "onboarding" | "suspended";
/** A verified storefront host and the business behind it. Server-only: holds the deployment. */
export type Site = { tenantId: string; slug: string; name: string; status: SiteStatus; deploymentId: string; hostname: string };

export type PublicContact = { phone: string | null; whatsapp: string | null; email: string | null; address: string | null };
export type PublicBranch = {
  id: string;
  name: string;
  address: string | null;
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  minOrderMinor: number;
  deliveryFeeMinor: number;
  orderingPaused: boolean;
  hours: Slot[];
  closures: Closure[];
};
export type PublicOptionGroup = {
  id: string; name: string; minSelections: number; maxSelections: number;
  options: { id: string; name: string; priceDeltaMinor: number }[];
};
export type PublicItem = {
  id: string;
  name: string;
  description: string | null;
  /** Base price; each size's own price is in `sizes`. */
  priceMinor: number;
  sizes: { id: string; name: string; priceMinor: number }[];
  available: boolean;
  imageAssetId: string | null;
  optionGroups: PublicOptionGroup[];
};
export type PublicCategory = { id: string; name: string; slug: string; items: PublicItem[] };
export type Storefront = {
  theme: Theme;
  logoAssetId: string | null;
  /** Wide banner photo for the hero; null shows the brand colours instead. */
  coverAssetId: string | null;
  contact: PublicContact;
  currency: string;
  timeZone: string;
  branches: PublicBranch[];
  menu: PublicCategory[];
};

/** The business behind a storefront host, or null for unknown, inactive or archived ones. */
export async function resolveSite(platform: pg.Pool, rawHost: string | null | undefined): Promise<Site | null> {
  const host = normalizeHost(rawHost);
  if (!host) return null;
  const { rows } = await platform.query<{ id: string; slug: string; name: string; status: SiteStatus; deployment_id: string }>(
    `select t.id, t.slug, t.name, t.status, t.deployment_id
       from platform.tenant_domains d join platform.tenants t on t.id = d.tenant_id
      where d.hostname = $1 and d.status = 'active' and t.status in ('active', 'onboarding', 'suspended')`,
    [host],
  );
  const r = rows[0];
  return r ? { tenantId: r.id, slug: r.slug, name: r.name, status: r.status, deploymentId: r.deployment_id, hostname: host } : null;
}

const time = (t: string) => t.slice(0, 5);

async function load(db: Db, tenantId: string, name: string, branding: "published" | "draft"): Promise<Storefront> {
  const settings = (await db.query(
    `select currency, timezone, contact_phone, contact_whatsapp, contact_email, contact_address
       from app.business_settings where tenant_id = $1`, [tenantId],
  )).rows[0];
  const brand = (await db.query(
    branding === "published"
      ? `select published_json as theme, published_logo_asset_id as logo, published_cover_asset_id as cover
           from app.branding where tenant_id = $1`
      : `select draft_json as theme, draft_logo_asset_id as logo, draft_cover_asset_id as cover
           from app.branding where tenant_id = $1`,
    [tenantId],
  )).rows[0];
  const parsed = themeSchema.safeParse(brand?.theme);

  const branches = (await db.query(
    `select id, name, address, pickup_enabled, delivery_enabled, min_order_minor::float8 as min_order,
            delivery_fee_minor::float8 as delivery_fee, ordering_paused
       from app.branches where tenant_id = $1 and active order by created_at, name`, [tenantId],
  )).rows;
  const hours = (await db.query(
    `select branch_id, weekday, opens_at::text as opens, closes_at::text as closes
       from app.branch_hours where tenant_id = $1 order by weekday, opens_at`, [tenantId],
  )).rows;
  const closures = (await db.query(
    `select branch_id, starts_at, ends_at from app.branch_closures
      where tenant_id = $1 and ends_at > now() order by starts_at`, [tenantId],
  )).rows;

  // Only what customers may see: published, not archived, in a published category.
  const categories = (await db.query(
    `select id, name, slug from app.categories
      where tenant_id = $1 and published and archived_at is null order by sort_order, name`, [tenantId],
  )).rows;
  const items = (await db.query(
    `select i.id, i.category_id, i.name, i.description, i.base_price_minor::float8 as price, i.available, i.image_asset_id
       from app.menu_items i
       join app.categories c on c.tenant_id = i.tenant_id and c.id = i.category_id
      where i.tenant_id = $1 and i.published and i.archived_at is null and c.published and c.archived_at is null
      order by i.sort_order, i.name`, [tenantId],
  )).rows;
  const sizes = (await db.query(
    `select id, item_id, name, price_delta_minor::float8 as delta from app.item_variants
      where tenant_id = $1 and enabled and archived_at is null order by sort_order, name`, [tenantId],
  )).rows;
  const links = (await db.query(
    `select l.item_id, g.id, g.name, g.min_selections, g.max_selections
       from app.item_modifier_groups l
       join app.modifier_groups g on g.tenant_id = l.tenant_id and g.id = l.group_id
      where l.tenant_id = $1 and g.archived_at is null order by l.display_order, g.name`, [tenantId],
  )).rows;
  const options = (await db.query(
    `select id, group_id, name, price_delta_minor::float8 as delta from app.modifier_options
      where tenant_id = $1 and enabled and archived_at is null order by sort_order, name`, [tenantId],
  )).rows;
  // Images only for ready assets (a missing or rejected one is simply not shown).
  const readyImages = new Set((await db.query(
    "select id from app.media_assets where tenant_id = $1 and status = 'ready'", [tenantId],
  )).rows.map((r) => r.id as string));

  const menu: PublicCategory[] = categories.map((c) => ({
    id: c.id, name: c.name, slug: c.slug,
    items: items.filter((i) => i.category_id === c.id).map((i) => ({
      id: i.id,
      name: i.name,
      description: i.description,
      priceMinor: i.price,
      sizes: sizes.filter((s) => s.item_id === i.id).map((s) => ({ id: s.id, name: s.name, priceMinor: Math.max(0, i.price + s.delta) })),
      available: i.available,
      imageAssetId: i.image_asset_id && readyImages.has(i.image_asset_id) ? i.image_asset_id : null,
      optionGroups: links.filter((l) => l.item_id === i.id).map((g) => ({
        id: g.id, name: g.name, minSelections: g.min_selections, maxSelections: g.max_selections,
        options: options.filter((o) => o.group_id === g.id).map((o) => ({ id: o.id, name: o.name, priceDeltaMinor: o.delta })),
      })).filter((g) => g.options.length > 0),
    })),
  })).filter((c) => c.items.length > 0);

  return {
    theme: parsed.success ? parsed.data : defaultTheme(name),
    logoAssetId: brand?.logo && readyImages.has(brand.logo) ? brand.logo : null,
    coverAssetId: brand?.cover && readyImages.has(brand.cover) ? brand.cover : null,
    contact: {
      phone: settings?.contact_phone ?? null, whatsapp: settings?.contact_whatsapp ?? null,
      email: settings?.contact_email ?? null, address: settings?.contact_address ?? null,
    },
    currency: settings?.currency ?? "PKR",
    timeZone: settings?.timezone ?? "UTC",
    branches: branches.map((b) => ({
      id: b.id, name: b.name, address: b.address, pickupEnabled: b.pickup_enabled, deliveryEnabled: b.delivery_enabled,
      minOrderMinor: b.min_order, deliveryFeeMinor: b.delivery_fee, orderingPaused: b.ordering_paused,
      hours: hours.filter((h) => h.branch_id === b.id).map((h) => ({ weekday: h.weekday as Weekday, opens: time(h.opens), closes: time(h.closes) })),
      closures: closures.filter((c) => c.branch_id === b.id).map((c) => ({ startsAt: c.starts_at, endsAt: c.ends_at })),
    })),
    menu,
  };
}

/** What customers see on this storefront: published branding and menu only. */
export async function getStorefront(router: DeploymentRouter, site: Site): Promise<Storefront> {
  return tenantTransaction(router.poolFor(site), { tenantId: site.tenantId }, (db) => load(db, site.tenantId, site.name, "published"));
}

/** The storefront with the draft branding, for staff checking changes before publishing. */
export async function previewStorefront(router: DeploymentRouter, ctx: TenantContext): Promise<Storefront> {
  requirePermission(ctx, "branding.manage");
  return tenantTransaction(router.poolFor(ctx), ctx, (db) => load(db, ctx.tenantId, ctx.name, "draft"));
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** How long a customer's image link works (spec 15.4: short-lived signed delivery). */
export const PUBLIC_IMAGE_TTL_SECONDS = 600;

/**
 * A short-lived link for an image customers may see on this storefront: the published logo
 * or cover photo, or the photo of an item on the public menu. Anything else (drafts, other businesses' or
 * hidden items' images) is null.
 */
export async function publicImageUrl(deps: MediaDeps, site: Site, assetId: string): Promise<string | null> {
  if (!UUID.test(assetId)) return null;
  const key = await tenantTransaction(deps.router.poolFor(site), { tenantId: site.tenantId }, async (db) =>
    (await db.query<{ storage_key: string }>(
      `select a.storage_key from app.media_assets a
        where a.tenant_id = $1 and a.id = $2 and a.status = 'ready'
          and (exists (select 1 from app.branding b where b.tenant_id = a.tenant_id 
                         and a.id in (b.published_logo_asset_id, b.published_cover_asset_id))
               or exists (select 1 from app.menu_items i
                            join app.categories c on c.tenant_id = i.tenant_id and c.id = i.category_id
                           where i.tenant_id = a.tenant_id and i.image_asset_id = a.id and i.published
                             and i.archived_at is null and c.published and c.archived_at is null))`,
      [site.tenantId, assetId],
    )).rows[0]?.storage_key,
  );
  return key ? deps.storage.signDownload(key, PUBLIC_IMAGE_TTL_SECONDS) : null;
}

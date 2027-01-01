// Menu management for restaurant staff (spec 11.1, 12.3; M3 CAT-001): categories, items and
// item sizes. Every write needs `menu.manage` and runs in one tenant transaction. Catalog
// rows are archived, never deleted, so later orders can keep pointing at them.
import { z } from "zod";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import type { TenantContext } from "../identity/access";
import { invalid, nameSchema as name, parse, priceSchema as price, readCatalog as read, UUID, writeCatalog as write, type Db } from "./common";
import { BADGES, MAX_BADGES, cleanBadges, type Badge } from "./rules";
import { nextFreeSlug, slugify } from "./slug";

export const MAX_VARIANTS = 20;
export const MAX_ITEM_GROUPS = 10;

export type AdminVariant = { id: string; name: string; priceDeltaMinor: number; enabled: boolean };
export type AdminMenuEntry = {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  basePriceMinor: number;
  published: boolean;
  available: boolean;
  variants: AdminVariant[];
  /** Option groups the item offers, in the order customers see them. */
  modifierGroups: { id: string; name: string }[];
  /** The item's photo (a ready media asset), or null. Turn into a link with viewUrls. */
  imageAssetId: string | null;
  /** Shown in the storefront's "Best sellers" (ADR-025). */
  featured: boolean;
  badges: Badge[];
};
export type AdminCategory = {
  id: string; name: string; slug: string; published: boolean;
  /** The category's photo for the storefront tiles, or null. */
  imageAssetId: string | null;
  items: AdminMenuEntry[];
};
export type CategoryOption = { id: string; name: string };

/** imageAssetId: a ready menu photo of this business, null to remove it, left out to keep it. */
export type CategoryInput = { name: string; published: boolean; imageAssetId?: string | null };
export type VariantInput = { id?: string; name: string; priceDeltaMinor: number; enabled: boolean };
export type MenuItemInput = {
  categoryId: string;
  name: string;
  description: string;
  basePriceMinor: number;
  published: boolean;
  available: boolean;
  variants: VariantInput[];
  /** Option group ids, in display order. */
  modifierGroupIds: string[];
  /** A ready menu photo of this business (from finishUpload), or null for none. */
  imageAssetId: string | null;
  /** Left out: not featured, no badges. */
  featured?: boolean;
  badges?: Badge[];
};
export type MoveDirection = "up" | "down";

const photoId = z.string().regex(UUID, "Upload the photo again.").nullable();
const categorySchema = z.object({ name: name(100), published: z.boolean(), imageAssetId: photoId.optional() });

const itemSchema = z
  .object({
    categoryId: z.string().regex(UUID, "Choose a category."),
    name: name(100),
    description: z.string().trim().max(500, "Use at most 500 characters."),
    basePriceMinor: price("Enter a price of zero or more.").min(0, "Enter a price of zero or more."),
    published: z.boolean(),
    available: z.boolean(),
    variants: z
      .array(z.object({
        id: z.string().regex(UUID).optional(),
        name: name(60),
        priceDeltaMinor: price("Enter a price change."),
        enabled: z.boolean(),
      }))
      .max(MAX_VARIANTS, `An item can have at most ${MAX_VARIANTS} sizes.`),
    modifierGroupIds: z
      .array(z.string().regex(UUID, "Choose an option group."))
      .max(MAX_ITEM_GROUPS, `An item can have at most ${MAX_ITEM_GROUPS} option groups.`)
      .refine((ids) => new Set(ids).size === ids.length, "Each option group can be added once."),
    imageAssetId: photoId,
    featured: z.boolean().default(false),
    badges: z
      .array(z.enum(BADGES, "Choose a badge from the list."))
      .max(MAX_BADGES, `Choose at most ${MAX_BADGES} badges.`)
      .default([])
      .transform(cleanBadges),
  })
  .superRefine((item, ctx) => {
    const seen = new Set<string>();
    item.variants.forEach((v, i) => {
      const key = v.name.trim().toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["variants", i, "name"], message: "Each size needs a different name." });
      seen.add(key);
      // Spec 10.4: a delta may be negative, but the final price never goes below zero.
      // (Only against a valid base price; a bad base price has its own message.)
      if (item.basePriceMinor >= 0 && item.basePriceMinor + v.priceDeltaMinor < 0) {
        ctx.addIssue({ code: "custom", path: ["variants", i, "priceDeltaMinor"], message: "This size would cost less than zero." });
      }
    });
  });

const categoryNotFound = () => new AppError("NOT_FOUND", "Category not found.");
const itemNotFound = () => new AppError("NOT_FOUND", "Menu item not found.");

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** The whole live menu for staff: categories in order, each with its items and sizes. */
export async function getAdminMenu(router: DeploymentRouter, ctx: TenantContext): Promise<AdminCategory[]> {
  return read(router, ctx, async (db) => {
    // Explicit tenant filters stay even with RLS: clarity and index use (spec 10.5).
    const categories = await db.query(
      `select id, name, slug, published, image_asset_id as "imageAssetId" from app.categories
        where tenant_id = $1 and archived_at is null
        order by sort_order, created_at, id`,
      [ctx.tenantId],
    );
    const items = await db.query(
      `select i.id, i.category_id as "categoryId", i.name, i.description, i.base_price_minor as "basePriceMinor",
              i.published, i.available, i.image_asset_id as "imageAssetId", i.featured, i.badges
         from app.menu_items i
        where i.tenant_id = $1 and i.archived_at is null
        order by i.sort_order, i.created_at, i.id`,
      [ctx.tenantId],
    );
    const ids = items.rows.map((i) => i.id);
    const variants = await variantsOf(db, ctx.tenantId, ids);
    const groups = await groupsOf(db, ctx.tenantId, ids);

    const byCategory = new Map<string, AdminCategory>(
      categories.rows.map((c) => [c.id, { ...c, items: [] as AdminMenuEntry[] }]),
    );
    for (const item of items.rows) {
      byCategory.get(item.categoryId)?.items.push({
        ...item,
        basePriceMinor: Number(item.basePriceMinor),
        badges: cleanBadges(item.badges),
        variants: variants.get(item.id) ?? [],
        modifierGroups: groups.get(item.id) ?? [],
      });
    }
    return [...byCategory.values()];
  });
}

/** One live item with its sizes and option groups, for the edit form. */
export async function getMenuItem(router: DeploymentRouter, ctx: TenantContext, itemId: string): Promise<AdminMenuEntry> {
  return read(router, ctx, async (db) => {
    if (!UUID.test(itemId)) throw itemNotFound();
    const { rows } = await db.query(
      `select id, category_id as "categoryId", name, description, base_price_minor as "basePriceMinor", published, available,
              image_asset_id as "imageAssetId", featured, badges
         from app.menu_items where tenant_id = $1 and id = $2 and archived_at is null`,
      [ctx.tenantId, itemId],
    );
    const item = rows[0];
    if (!item) throw itemNotFound();
    const variants = await variantsOf(db, ctx.tenantId, [itemId]);
    const groups = await groupsOf(db, ctx.tenantId, [itemId]);
    return {
      ...item,
      basePriceMinor: Number(item.basePriceMinor),
      badges: cleanBadges(item.badges),
      variants: variants.get(itemId) ?? [],
      modifierGroups: groups.get(itemId) ?? [],
    };
  });
}

/** Live categories, in menu order, for a category picker. */
export async function listCategoryOptions(router: DeploymentRouter, ctx: TenantContext): Promise<CategoryOption[]> {
  return read(router, ctx, async (db) =>
    (await db.query(
      `select id, name from app.categories where tenant_id = $1 and archived_at is null
        order by sort_order, created_at, id`,
      [ctx.tenantId],
    )).rows,
  );
}

async function variantsOf(db: Db, tenantId: string, itemIds: string[]): Promise<Map<string, AdminVariant[]>> {
  const result = new Map<string, AdminVariant[]>();
  if (itemIds.length === 0) return result;
  const { rows } = await db.query(
    `select id, item_id, name, price_delta_minor, enabled from app.item_variants
      where tenant_id = $1 and item_id = any($2) and archived_at is null
      order by sort_order, created_at, id`,
    [tenantId, itemIds],
  );
  for (const r of rows) {
    const list = result.get(r.item_id) ?? [];
    list.push({ id: r.id, name: r.name, priceDeltaMinor: Number(r.price_delta_minor), enabled: r.enabled });
    result.set(r.item_id, list);
  }
  return result;
}

/** Live option groups linked to each item, in display order (archived groups are left out). */
async function groupsOf(db: Db, tenantId: string, itemIds: string[]): Promise<Map<string, { id: string; name: string }[]>> {
  const result = new Map<string, { id: string; name: string }[]>();
  if (itemIds.length === 0) return result;
  const { rows } = await db.query(
    `select l.item_id, g.id, g.name
       from app.item_modifier_groups l
       join app.modifier_groups g on g.tenant_id = l.tenant_id and g.id = l.group_id
      where l.tenant_id = $1 and l.item_id = any($2) and g.archived_at is null
      order by l.display_order, g.name, g.id`,
    [tenantId, itemIds],
  );
  for (const r of rows) {
    const list = result.get(r.item_id) ?? [];
    list.push({ id: r.id, name: r.name });
    result.set(r.item_id, list);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export async function createCategory(router: DeploymentRouter, ctx: TenantContext, input: CategoryInput): Promise<{ id: string }> {
  const data = parse(categorySchema, input);
  return write(router, ctx, async (db) => {
    const imageAssetId = data.imageAssetId ?? null;
    if (imageAssetId !== null) await checkMenuPhoto(db, ctx.tenantId, imageAssetId);
    const slug = await freeSlug(db, "categories", ctx.tenantId, slugify(data.name, "category"));
    const { rows } = await db.query(
      `insert into app.categories (tenant_id, name, slug, published, image_asset_id, sort_order)
       values ($1, $2, $3, $4, $5,
               (select coalesce(max(sort_order), 0) + 10 from app.categories where tenant_id = $1))
       returning id`,
      [ctx.tenantId, data.name, slug, data.published, imageAssetId],
    );
    return { id: rows[0].id };
  });
}

/**
 * Renames a category, shows/hides it or changes its photo. Its web address stays the same, so
 * links keep working.
 */
export async function updateCategory(
  router: DeploymentRouter, ctx: TenantContext, categoryId: string, input: CategoryInput,
): Promise<void> {
  const data = parse(categorySchema, input);
  return write(router, ctx, async (db) => {
    if (!UUID.test(categoryId)) throw categoryNotFound();
    if (data.imageAssetId) await checkMenuPhoto(db, ctx.tenantId, data.imageAssetId);
    const { rowCount } = await db.query(
      `update app.categories
          set name = $3, published = $4, updated_at = now(),
              image_asset_id = case when $5 then $6::uuid else image_asset_id end
        where tenant_id = $1 and id = $2 and archived_at is null`,
      [ctx.tenantId, categoryId, data.name, data.published, data.imageAssetId !== undefined, data.imageAssetId ?? null],
    );
    if (rowCount === 0) throw categoryNotFound();
  });
}

/** Archives an empty category. Items must be moved or archived first. */
export async function archiveCategory(router: DeploymentRouter, ctx: TenantContext, categoryId: string): Promise<void> {
  return write(router, ctx, async (db) => {
    if (!UUID.test(categoryId)) throw categoryNotFound();
    const locked = await db.query(
      `select id from app.categories where tenant_id = $1 and id = $2 and archived_at is null for update`,
      [ctx.tenantId, categoryId],
    );
    if (locked.rowCount === 0) throw categoryNotFound();
    // An item insert into this category locks the category row too (FK), so this count holds.
    const { rows } = await db.query(
      `select count(*)::int as n from app.menu_items where tenant_id = $1 and category_id = $2 and archived_at is null`,
      [ctx.tenantId, categoryId],
    );
    if (rows[0].n > 0) {
      throw new AppError("VALIDATION_FAILED", "Move or archive this category's items first.");
    }
    await db.query(
      `update app.categories set archived_at = now(), published = false, updated_at = now()
        where tenant_id = $1 and id = $2`,
      [ctx.tenantId, categoryId],
    );
  });
}

export async function moveCategory(router: DeploymentRouter, ctx: TenantContext, categoryId: string, direction: MoveDirection): Promise<void> {
  return write(router, ctx, async (db) => {
    if (!UUID.test(categoryId)) throw categoryNotFound();
    const { rows } = await db.query<{ id: string }>(
      `select id from app.categories where tenant_id = $1 and archived_at is null
        order by sort_order, created_at, id for update`,
      [ctx.tenantId],
    );
    await reorder(db, "categories", ctx.tenantId, rows.map((r) => r.id), categoryId, direction, categoryNotFound);
  });
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

/**
 * Creates an item (itemId null) or updates one, with its full list of sizes, in one
 * transaction. Sizes left out of `variants` are archived; sizes with an `id` are updated.
 */
export async function saveMenuItem(
  router: DeploymentRouter, ctx: TenantContext, itemId: string | null, input: MenuItemInput,
): Promise<{ id: string }> {
  const data = parse(itemSchema, input);
  return write(router, ctx, async (db) => {
    const category = await db.query(
      // FOR SHARE: an archive of this category waits for this save, then sees the item.
      `select id from app.categories where tenant_id = $1 and id = $2 and archived_at is null for share`,
      [ctx.tenantId, data.categoryId],
    );
    if (category.rowCount === 0) {
      throw invalid({ categoryId: "Choose a category." });
    }
    if (data.imageAssetId !== null) await checkMenuPhoto(db, ctx.tenantId, data.imageAssetId);
    const description = data.description || null;
    const nextSort = `(select coalesce(max(sort_order), 0) + 10 from app.menu_items where tenant_id = $1 and category_id = $2)`;

    let id: string;
    if (itemId === null) {
      const slug = await freeSlug(db, "menu_items", ctx.tenantId, slugify(data.name, "item"));
      const { rows } = await db.query(
        `insert into app.menu_items
           (tenant_id, category_id, name, slug, description, base_price_minor, published, available, image_asset_id,
            featured, badges, sort_order)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, ${nextSort})
         returning id`,
        [ctx.tenantId, data.categoryId, data.name, slug, description, data.basePriceMinor, data.published, data.available, data.imageAssetId,
         data.featured, data.badges],
      );
      id = rows[0].id;
    } else {
      if (!UUID.test(itemId)) throw itemNotFound();
      const current = await db.query(
        `select category_id from app.menu_items where tenant_id = $1 and id = $2 and archived_at is null for update`,
        [ctx.tenantId, itemId],
      );
      if (current.rowCount === 0) throw itemNotFound();
      const moved = current.rows[0].category_id !== data.categoryId;
      await db.query(
        `update app.menu_items
            set category_id = $2, name = $3, description = $4, base_price_minor = $5, published = $6, available = $7,
                sort_order = case when $8 then ${nextSort} else sort_order end, image_asset_id = $10,
                featured = $11, badges = $12, updated_at = now()
          where tenant_id = $1 and id = $9`,
        [ctx.tenantId, data.categoryId, data.name, description, data.basePriceMinor, data.published, data.available, moved, itemId,
         data.imageAssetId, data.featured, data.badges],
      );
      id = itemId;
    }

    await replaceVariants(db, ctx.tenantId, id, data.variants);
    await replaceGroupLinks(db, ctx.tenantId, id, data.modifierGroupIds);
    return { id };
  });
}

/**
 * A photo must be a ready menu photo of this business. Ready assets never change again, so no
 * lock is needed. Another business's asset isn't visible here (RLS) and the composite FK would
 * refuse it anyway.
 */
async function checkMenuPhoto(db: Db, tenantId: string, assetId: string) {
  const photo = await db.query(
    `select 1 from app.media_assets where tenant_id = $1 and id = $2 and purpose = 'menu' and status = 'ready'`,
    [tenantId, assetId],
  );
  if (photo.rowCount === 0) throw invalid({ imageAssetId: "Upload the photo again." });
}

async function replaceVariants(db: Db, tenantId: string, itemId: string, variants: VariantInput[]) {
  const existing = await db.query<{ id: string }>(
    `select id from app.item_variants where tenant_id = $1 and item_id = $2 and archived_at is null for update`,
    [tenantId, itemId],
  );
  const live = new Set(existing.rows.map((r) => r.id));
  const kept = new Set<string>();
  variants.forEach((v, i) => {
    if (v.id === undefined) return;
    if (!live.has(v.id) || kept.has(v.id)) {
      throw invalid({ [`variants.${i}.name`]: "This size was changed elsewhere. Reload the page and try again." });
    }
    kept.add(v.id);
  });

  const removed = [...live].filter((id) => !kept.has(id));
  if (removed.length > 0) {
    await db.query(
      `update app.item_variants set archived_at = now(), updated_at = now()
        where tenant_id = $1 and id = any($2)`,
      [tenantId, removed],
    );
  }
  // Park kept sizes under unique placeholder names first, so swapping two names
  // ("Small" <-> "Large") doesn't trip the one-live-name-per-item index halfway through.
  if (kept.size > 0) {
    await db.query(
      `update app.item_variants set name = id::text where tenant_id = $1 and id = any($2)`,
      [tenantId, [...kept]],
    );
  }
  for (const [i, v] of variants.entries()) {
    if (v.id !== undefined) {
      await db.query(
        `update app.item_variants
            set name = $3, price_delta_minor = $4, enabled = $5, sort_order = $6, updated_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, v.id, v.name, v.priceDeltaMinor, v.enabled, (i + 1) * 10],
      );
    } else {
      await db.query(
        `insert into app.item_variants (tenant_id, item_id, name, price_delta_minor, enabled, sort_order)
         values ($1, $2, $3, $4, $5, $6)`,
        [tenantId, itemId, v.name, v.priceDeltaMinor, v.enabled, (i + 1) * 10],
      );
    }
  }
}

/** Links exactly these live option groups to the item, in this order. */
async function replaceGroupLinks(db: Db, tenantId: string, itemId: string, groupIds: string[]) {
  if (groupIds.length > 0) {
    // FOR SHARE: archiving one of these groups waits for this save, then removes the link.
    const { rows } = await db.query<{ id: string }>(
      `select id from app.modifier_groups where tenant_id = $1 and id = any($2) and archived_at is null for share`,
      [tenantId, groupIds],
    );
    if (rows.length !== groupIds.length) {
      throw invalid({ modifierGroupIds: "An option group was removed elsewhere. Reload the page and try again." });
    }
  }
  await db.query(
    `delete from app.item_modifier_groups where tenant_id = $1 and item_id = $2 and not (group_id = any($3))`,
    [tenantId, itemId, groupIds],
  );
  await db.query(
    `insert into app.item_modifier_groups (tenant_id, item_id, group_id, display_order)
     select $1, $2, g.id, g.position * 10 from unnest($3::uuid[]) with ordinality as g(id, position)
     on conflict (tenant_id, item_id, group_id) do update set display_order = excluded.display_order`,
    [tenantId, itemId, groupIds],
  );
}

/** The quick "sold out" switch: hides an item from ordering without unpublishing it (spec 4). */
export async function setItemAvailability(
  router: DeploymentRouter, ctx: TenantContext, itemId: string, available: boolean,
): Promise<void> {
  return write(router, ctx, async (db) => {
    if (!UUID.test(itemId)) throw itemNotFound();
    const { rowCount } = await db.query(
      `update app.menu_items set available = $3, updated_at = now()
        where tenant_id = $1 and id = $2 and archived_at is null`,
      [ctx.tenantId, itemId, available],
    );
    if (rowCount === 0) throw itemNotFound();
  });
}

export async function archiveMenuItem(router: DeploymentRouter, ctx: TenantContext, itemId: string): Promise<void> {
  return write(router, ctx, async (db) => {
    if (!UUID.test(itemId)) throw itemNotFound();
    const { rowCount } = await db.query(
      `update app.menu_items set archived_at = now(), published = false, updated_at = now()
        where tenant_id = $1 and id = $2 and archived_at is null`,
      [ctx.tenantId, itemId],
    );
    if (rowCount === 0) throw itemNotFound();
  });
}

/** Moves an item one place up or down within its category. */
export async function moveMenuItem(router: DeploymentRouter, ctx: TenantContext, itemId: string, direction: MoveDirection): Promise<void> {
  return write(router, ctx, async (db) => {
    if (!UUID.test(itemId)) throw itemNotFound();
    const { rows } = await db.query<{ id: string }>(
      `select id from app.menu_items
        where tenant_id = $1 and archived_at is null
          and category_id = (select category_id from app.menu_items where tenant_id = $1 and id = $2 and archived_at is null)
        order by sort_order, created_at, id for update`,
      [ctx.tenantId, itemId],
    );
    await reorder(db, "menu_items", ctx.tenantId, rows.map((r) => r.id), itemId, direction, itemNotFound);
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Swaps one row with its neighbour and renumbers the list 10, 20, 30, ... (only rows that change). */
async function reorder(
  db: Db, table: "categories" | "menu_items", tenantId: string, ordered: string[], id: string,
  direction: MoveDirection, notFound: () => AppError,
) {
  const from = ordered.indexOf(id);
  if (from === -1) throw notFound();
  const to = direction === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= ordered.length) return; // already first or last
  [ordered[from], ordered[to]] = [ordered[to]!, ordered[from]!];
  await db.query(
    `update app.${table} t set sort_order = v.position * 10, updated_at = now()
       from unnest($2::uuid[]) with ordinality as v(id, position)
      where t.tenant_id = $1 and t.id = v.id and t.sort_order <> v.position * 10`,
    [tenantId, ordered],
  );
}

/**
 * A web address not used by any row of the table, archived ones included (old links must
 * never point at a different item).
 */
async function freeSlug(db: Db, table: "categories" | "menu_items", tenantId: string, base: string): Promise<string> {
  // Concurrent writers wanting the same address queue here until this transaction ends,
  // then read the row the first one committed. (Slugs hold only a-z, 0-9 and "-", so the
  // LIKE pattern has no wildcards of its own.)
  await db.query("select pg_advisory_xact_lock(hashtext($1))", [`${table}:${tenantId}:${base}`]);
  const { rows } = await db.query<{ slug: string }>(
    `select slug from app.${table} where tenant_id = $1 and (slug = $2 or slug like $2 || '-%')`,
    [tenantId, base],
  );
  return nextFreeSlug(base, rows.map((r) => r.slug));
}

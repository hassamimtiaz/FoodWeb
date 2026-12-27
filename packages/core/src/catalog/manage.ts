// Menu management for restaurant staff (spec 11.1, 12.3; M3 CAT-001): categories, items and
// item sizes. Every write needs `menu.manage` and runs in one tenant transaction. Catalog
// rows are archived, never deleted, so later orders can keep pointing at them.
import type pg from "pg";
import { z } from "zod";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";
import { MAX_MINOR } from "../money";
import { nextFreeSlug, slugify } from "./slug";

export const MAX_VARIANTS = 20;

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
};
export type AdminCategory = { id: string; name: string; slug: string; published: boolean; items: AdminMenuEntry[] };
export type CategoryOption = { id: string; name: string };

export type CategoryInput = { name: string; published: boolean };
export type VariantInput = { id?: string; name: string; priceDeltaMinor: number; enabled: boolean };
export type MenuItemInput = {
  categoryId: string;
  name: string;
  description: string;
  basePriceMinor: number;
  published: boolean;
  available: boolean;
  variants: VariantInput[];
};
export type MoveDirection = "up" | "down";

type Db = pg.PoolClient;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const name = (max: number) =>
  z.string().trim().min(1, "Enter a name.").max(max, `Use at most ${max} characters.`);
// A typed price the form couldn't read arrives as NaN and gets the same message.
const price = (message: string) =>
  z.number({ error: message }).int(message).min(-MAX_MINOR, message).max(MAX_MINOR, message);

const categorySchema = z.object({ name: name(100), published: z.boolean() });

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

// Field names the forms use: basePriceMinor -> basePrice, variants.0.priceDeltaMinor -> variants.0.price.
const FIELD_NAMES: Record<string, string> = { basePriceMinor: "basePrice", priceDeltaMinor: "price" };

function validationError(error: z.ZodError): AppError {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.map((p) => FIELD_NAMES[String(p)] ?? String(p)).join(".") || "form";
    fields[key] ??= issue.message;
  }
  return new AppError("VALIDATION_FAILED", "Check the highlighted fields.", fields);
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw validationError(parsed.error);
  return parsed.data;
}

const categoryNotFound = () => new AppError("NOT_FOUND", "Category not found.");
const itemNotFound = () => new AppError("NOT_FOUND", "Menu item not found.");

function read<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "menu.read");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}
function write<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "menu.manage");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** The whole live menu for staff: categories in order, each with its items and sizes. */
export async function getAdminMenu(router: DeploymentRouter, ctx: TenantContext): Promise<AdminCategory[]> {
  return read(router, ctx, async (db) => {
    // Explicit tenant filters stay even with RLS: clarity and index use (spec 10.5).
    const categories = await db.query(
      `select id, name, slug, published from app.categories
        where tenant_id = $1 and archived_at is null
        order by sort_order, created_at, id`,
      [ctx.tenantId],
    );
    const items = await db.query(
      `select i.id, i.category_id as "categoryId", i.name, i.description, i.base_price_minor as "basePriceMinor",
              i.published, i.available
         from app.menu_items i
        where i.tenant_id = $1 and i.archived_at is null
        order by i.sort_order, i.created_at, i.id`,
      [ctx.tenantId],
    );
    const variants = await variantsOf(db, ctx.tenantId, items.rows.map((i) => i.id));

    const byCategory = new Map<string, AdminCategory>(
      categories.rows.map((c) => [c.id, { ...c, items: [] as AdminMenuEntry[] }]),
    );
    for (const item of items.rows) {
      byCategory.get(item.categoryId)?.items.push({
        ...item,
        basePriceMinor: Number(item.basePriceMinor),
        variants: variants.get(item.id) ?? [],
      });
    }
    return [...byCategory.values()];
  });
}

/** One live item with its sizes, for the edit form. */
export async function getMenuItem(router: DeploymentRouter, ctx: TenantContext, itemId: string): Promise<AdminMenuEntry> {
  return read(router, ctx, async (db) => {
    if (!UUID.test(itemId)) throw itemNotFound();
    const { rows } = await db.query(
      `select id, category_id as "categoryId", name, description, base_price_minor as "basePriceMinor", published, available
         from app.menu_items where tenant_id = $1 and id = $2 and archived_at is null`,
      [ctx.tenantId, itemId],
    );
    const item = rows[0];
    if (!item) throw itemNotFound();
    const variants = await variantsOf(db, ctx.tenantId, [itemId]);
    return { ...item, basePriceMinor: Number(item.basePriceMinor), variants: variants.get(itemId) ?? [] };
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

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export async function createCategory(router: DeploymentRouter, ctx: TenantContext, input: CategoryInput): Promise<{ id: string }> {
  const data = parse(categorySchema, input);
  return write(router, ctx, async (db) => {
    const slug = await freeSlug(db, "categories", ctx.tenantId, slugify(data.name, "category"));
    const { rows } = await db.query(
      `insert into app.categories (tenant_id, name, slug, published, sort_order)
       values ($1, $2, $3, $4,
               (select coalesce(max(sort_order), 0) + 10 from app.categories where tenant_id = $1))
       returning id`,
      [ctx.tenantId, data.name, slug, data.published],
    );
    return { id: rows[0].id };
  });
}

/** Renames a category or shows/hides it. Its web address stays the same, so links keep working. */
export async function updateCategory(
  router: DeploymentRouter, ctx: TenantContext, categoryId: string, input: CategoryInput,
): Promise<void> {
  const data = parse(categorySchema, input);
  return write(router, ctx, async (db) => {
    if (!UUID.test(categoryId)) throw categoryNotFound();
    const { rowCount } = await db.query(
      `update app.categories set name = $3, published = $4, updated_at = now()
        where tenant_id = $1 and id = $2 and archived_at is null`,
      [ctx.tenantId, categoryId, data.name, data.published],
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
      throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", { categoryId: "Choose a category." });
    }
    const description = data.description || null;
    const nextSort = `(select coalesce(max(sort_order), 0) + 10 from app.menu_items where tenant_id = $1 and category_id = $2)`;

    let id: string;
    if (itemId === null) {
      const slug = await freeSlug(db, "menu_items", ctx.tenantId, slugify(data.name, "item"));
      const { rows } = await db.query(
        `insert into app.menu_items
           (tenant_id, category_id, name, slug, description, base_price_minor, published, available, sort_order)
         values ($1, $2, $3, $4, $5, $6, $7, $8, ${nextSort})
         returning id`,
        [ctx.tenantId, data.categoryId, data.name, slug, description, data.basePriceMinor, data.published, data.available],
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
                sort_order = case when $8 then ${nextSort} else sort_order end, updated_at = now()
          where tenant_id = $1 and id = $9`,
        [ctx.tenantId, data.categoryId, data.name, description, data.basePriceMinor, data.published, data.available, moved, itemId],
      );
      id = itemId;
    }

    await replaceVariants(db, ctx.tenantId, id, data.variants);
    return { id };
  });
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
      throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", {
        [`variants.${i}.name`]: "This size was changed elsewhere. Reload the page and try again.",
      });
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

// Option groups for restaurant staff (spec 9.2, 11.1; M3 CAT-001): e.g. "Dips" with Garlic,
// Chilli and Mint. Items link to groups (saveMenuItem). Rule: a customer picks each option at
// most once; min/max count how many different options are picked. Groups and options are
// archived, never deleted.
import { z } from "zod";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import type { TenantContext } from "../identity/access";
import { MAX_MINOR } from "../money";
import { invalid, nameSchema, parse, priceSchema, readCatalog, UUID, writeCatalog, type Db } from "./common";

export const MAX_OPTIONS = 30;
const MAX_SELECTIONS = 50; // the database's limit

export type AdminModifierOption = { id: string; name: string; priceDeltaMinor: number; enabled: boolean };
export type AdminModifierGroup = {
  id: string;
  name: string;
  minSelections: number;
  maxSelections: number;
  options: AdminModifierOption[];
  /** Live items that offer this group. */
  itemCount: number;
};
export type ModifierOptionInput = { id?: string; name: string; priceDeltaMinor: number; enabled: boolean };
export type ModifierGroupInput = { name: string; minSelections: number; maxSelections: number; options: ModifierOptionInput[] };

export { describeSelectionRule } from "./rules";

const count = (message: string, min: number) =>
  z.number({ error: message }).int(message).min(min, message).max(MAX_SELECTIONS, message);

const groupSchema = z
  .object({
    name: nameSchema(60),
    minSelections: count("Enter a number from 0 to 50.", 0),
    maxSelections: count("Enter a number from 1 to 50.", 1),
    options: z
      .array(z.object({
        id: z.string().regex(UUID).optional(),
        name: nameSchema(60),
        priceDeltaMinor: priceSchema("Enter an extra price of zero or more.").min(0, "Enter an extra price of zero or more.").max(MAX_MINOR),
        enabled: z.boolean(),
      }))
      .min(1, "Add at least one option.")
      .max(MAX_OPTIONS, `A group can have at most ${MAX_OPTIONS} options.`),
  })
  .superRefine((g, ctx) => {
    const seen = new Set<string>();
    g.options.forEach((o, i) => {
      const key = o.name.trim().toLowerCase();
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: ["options", i, "name"], message: "Each option needs a different name." });
      seen.add(key);
    });
    if (g.minSelections > g.maxSelections) {
      ctx.addIssue({ code: "custom", path: ["maxSelections"], message: "Must be at least the minimum." });
      return;
    }
    // A required group must offer enough options, or the item could never be ordered.
    const offered = g.options.filter((o) => o.enabled).length;
    if (g.minSelections > offered) {
      ctx.addIssue({
        code: "custom", path: ["minSelections"],
        message: `Customers must pick ${g.minSelections}, but only ${offered} ${offered === 1 ? "option is" : "options are"} offered.`,
      });
    }
  });

const groupNotFound = () => new AppError("NOT_FOUND", "Option group not found.");
const NAME_TAKEN = { name: "You already have an option group with this name." };

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Every live option group, by name, with its options and how many items use it. */
export async function listModifierGroups(router: DeploymentRouter, ctx: TenantContext): Promise<AdminModifierGroup[]> {
  return readCatalog(router, ctx, (db) => loadGroups(db, ctx.tenantId, null));
}

export async function getModifierGroup(router: DeploymentRouter, ctx: TenantContext, groupId: string): Promise<AdminModifierGroup> {
  return readCatalog(router, ctx, async (db) => {
    if (!UUID.test(groupId)) throw groupNotFound();
    const [group] = await loadGroups(db, ctx.tenantId, groupId);
    if (!group) throw groupNotFound();
    return group;
  });
}

async function loadGroups(db: Db, tenantId: string, groupId: string | null): Promise<AdminModifierGroup[]> {
  const { rows: groups } = await db.query(
    `select g.id, g.name, g.min_selections as "minSelections", g.max_selections as "maxSelections",
            (select count(*)::int from app.item_modifier_groups l
               join app.menu_items i on i.tenant_id = l.tenant_id and i.id = l.item_id
              where l.tenant_id = g.tenant_id and l.group_id = g.id and i.archived_at is null) as "itemCount"
       from app.modifier_groups g
      where g.tenant_id = $1 and g.archived_at is null and ($2::uuid is null or g.id = $2)
      order by lower(g.name), g.id`,
    [tenantId, groupId],
  );
  if (groups.length === 0) return [];
  const { rows: options } = await db.query(
    `select id, group_id, name, price_delta_minor, enabled from app.modifier_options
      where tenant_id = $1 and group_id = any($2) and archived_at is null
      order by sort_order, created_at, id`,
    [tenantId, groups.map((g) => g.id)],
  );
  return groups.map((g) => ({
    ...g,
    options: options
      .filter((o) => o.group_id === g.id)
      .map((o) => ({ id: o.id, name: o.name, priceDeltaMinor: Number(o.price_delta_minor), enabled: o.enabled })),
  }));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Creates a group (groupId null) or updates one, with its full list of options, in one
 * transaction. Options left out are archived; options with an `id` are updated.
 */
export async function saveModifierGroup(
  router: DeploymentRouter, ctx: TenantContext, groupId: string | null, input: ModifierGroupInput,
): Promise<{ id: string }> {
  const data = parse(groupSchema, input);
  return writeCatalog(router, ctx, async (db) => {
    let id: string;
    if (groupId === null) {
      const { rows } = await insertOrNameTaken(db,
        `insert into app.modifier_groups (tenant_id, name, min_selections, max_selections)
         values ($1, $2, $3, $4) returning id`,
        [ctx.tenantId, data.name, data.minSelections, data.maxSelections],
      );
      id = rows[0].id;
    } else {
      if (!UUID.test(groupId)) throw groupNotFound();
      const { rowCount } = await insertOrNameTaken(db,
        `update app.modifier_groups set name = $3, min_selections = $4, max_selections = $5, updated_at = now()
          where tenant_id = $1 and id = $2 and archived_at is null`,
        [ctx.tenantId, groupId, data.name, data.minSelections, data.maxSelections],
      );
      if (rowCount === 0) throw groupNotFound();
      id = groupId;
    }
    await replaceOptions(db, ctx.tenantId, id, data.options);
    return { id };
  });
}

/** Runs a write that may hit the one-live-name index, inside a savepoint so the error can be reported. */
async function insertOrNameTaken(db: Db, text: string, values: unknown[]) {
  await db.query("savepoint group_name");
  try {
    const result = await db.query(text, values);
    await db.query("release savepoint group_name");
    return result;
  } catch (e) {
    await db.query("rollback to savepoint group_name");
    if ((e as { constraint?: string }).constraint === "modifier_groups_live_name_idx") throw invalid(NAME_TAKEN);
    throw e;
  }
}

async function replaceOptions(db: Db, tenantId: string, groupId: string, options: ModifierOptionInput[]) {
  const existing = await db.query<{ id: string }>(
    `select id from app.modifier_options where tenant_id = $1 and group_id = $2 and archived_at is null for update`,
    [tenantId, groupId],
  );
  const live = new Set(existing.rows.map((r) => r.id));
  const kept = new Set<string>();
  options.forEach((o, i) => {
    if (o.id === undefined) return;
    if (!live.has(o.id) || kept.has(o.id)) {
      throw invalid({ [`options.${i}.name`]: "This option was changed elsewhere. Reload the page and try again." });
    }
    kept.add(o.id);
  });

  const removed = [...live].filter((id) => !kept.has(id));
  if (removed.length > 0) {
    await db.query(
      `update app.modifier_options set archived_at = now(), updated_at = now() where tenant_id = $1 and id = any($2)`,
      [tenantId, removed],
    );
  }
  // Park kept options under unique placeholder names first, so swapping two names in one
  // save doesn't trip the one-live-name-per-group index halfway through.
  if (kept.size > 0) {
    await db.query(`update app.modifier_options set name = id::text where tenant_id = $1 and id = any($2)`, [tenantId, [...kept]]);
  }
  for (const [i, o] of options.entries()) {
    if (o.id !== undefined) {
      await db.query(
        `update app.modifier_options set name = $3, price_delta_minor = $4, enabled = $5, sort_order = $6, updated_at = now()
          where tenant_id = $1 and id = $2`,
        [tenantId, o.id, o.name, o.priceDeltaMinor, o.enabled, (i + 1) * 10],
      );
    } else {
      await db.query(
        `insert into app.modifier_options (tenant_id, group_id, name, price_delta_minor, enabled, sort_order)
         values ($1, $2, $3, $4, $5, $6)`,
        [tenantId, groupId, o.name, o.priceDeltaMinor, o.enabled, (i + 1) * 10],
      );
    }
  }
}

/** Archives a group and takes it off every item that offered it. Its name becomes free again. */
export async function archiveModifierGroup(router: DeploymentRouter, ctx: TenantContext, groupId: string): Promise<void> {
  return writeCatalog(router, ctx, async (db) => {
    if (!UUID.test(groupId)) throw groupNotFound();
    const { rowCount } = await db.query(
      `update app.modifier_groups set archived_at = now(), updated_at = now()
        where tenant_id = $1 and id = $2 and archived_at is null`,
      [ctx.tenantId, groupId],
    );
    if (rowCount === 0) throw groupNotFound();
    await db.query(`delete from app.item_modifier_groups where tenant_id = $1 and group_id = $2`, [ctx.tenantId, groupId]);
  });
}

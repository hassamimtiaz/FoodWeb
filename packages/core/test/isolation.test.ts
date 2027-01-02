// Tenant isolation (spec 10.6, SEC-001), run as the real runtime roles, never as postgres.
// Needs the local stack with fixtures: pnpm db:start && pnpm db:reset:local.
import { execFileSync } from "node:child_process";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { tenantTransaction } from "../src/db";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 1 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 2 });
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 1 });
afterAll(() => Promise.all([owner.end(), app.end(), platform.end()]));

const A = "00000000-0000-4000-a000-00000000000a";
const B = "00000000-0000-4000-a000-00000000000b";
const B_ITEM = "00000000-0000-4000-9000-0000000000b1";
const B_CATEGORY = "00000000-0000-4000-f000-0000000000b1";
const A_CATEGORY = "00000000-0000-4000-f000-0000000000a1";

const asTenant = <T>(tenantId: string, work: (db: pg.PoolClient) => Promise<T>) =>
  tenantTransaction(app, { tenantId }, work);

const newItem = (tenantId: string, categoryId: string, slug: string) => ({
  text: `insert into app.menu_items (tenant_id, category_id, name, slug, base_price_minor)
         values ($1, $2, 'Test item', $3, 100) returning id`,
  values: [tenantId, categoryId, slug],
});

describe("reads", () => {
  it("each tenant sees only its own rows", async () => {
    const a = await asTenant(A, async (db) => (await db.query("select distinct tenant_id from app.menu_items")).rows);
    const b = await asTenant(B, async (db) => (await db.query("select distinct tenant_id from app.menu_items")).rows);
    expect(a).toEqual([{ tenant_id: A }]);
    expect(b).toEqual([{ tenant_id: B }]);
  });

  it("A cannot read B's item by its exact id", async () => {
    const rows = await asTenant(A, async (db) =>
      (await db.query("select id from app.menu_items where id = $1", [B_ITEM])).rows,
    );
    expect(rows).toEqual([]);
  });

  it("each tenant sees only its own settings", async () => {
    const a = await asTenant(A, async (db) => (await db.query("select tenant_id, currency from app.business_settings")).rows);
    const b = await asTenant(B, async (db) => (await db.query("select tenant_id, currency from app.business_settings")).rows);
    expect(a).toEqual([{ tenant_id: A, currency: "PKR" }]);
    expect(b).toEqual([{ tenant_id: B, currency: "USD" }]);
  });

  it("a tenant can only create its own local tenant record", async () => {
    await expect(asTenant(A, (db) => db.query("insert into app.tenants (id) values ($1)", [B]))).rejects.toThrow(/row-level security/);
  });

  it("A sees only its own local tenant record", async () => {
    const rows = await asTenant(A, async (db) => (await db.query("select id from app.tenants")).rows);
    expect(rows).toEqual([{ id: A }]);
  });

  it("without tenant context nothing is visible", async () => {
    for (const table of ["tenants", "business_settings", "branches", "categories", "menu_items", "item_variants",
                         "modifier_groups", "modifier_options", "item_modifier_groups", "media_assets", "branding",
                         "branch_hours", "branch_closures", "branch_order_counters", "orders", "order_items",
                         "order_item_modifiers", "order_status_history", "payments", "order_idempotency_keys",
                         "order_tracking_tokens", "outbox_events", "refunds", "notification_deliveries",
                         "ingredients", "ingredient_stock", "stock_movements", "storefront_banners"]) {
      const { rows } = await app.query(`select count(*)::int as n from app.${table}`);
      expect(rows[0].n, table).toBe(0);
    }
  });
});

describe("writes", () => {
  it("A cannot insert a row for B", async () => {
    await expect(asTenant(A, (db) => db.query(newItem(B, B_CATEGORY, "x-for-b")))).rejects.toThrow(/row-level security/);
  });

  it("A cannot link its item to B's category (composite FK)", async () => {
    await expect(asTenant(A, (db) => db.query(newItem(A, B_CATEGORY, "x-cross")))).rejects.toThrow(/foreign key/);
  });

  it("A cannot update or move B's item", async () => {
    const updated = await asTenant(A, async (db) =>
      (await db.query("update app.menu_items set name = 'hacked' where id = $1", [B_ITEM])).rowCount,
    );
    expect(updated).toBe(0);
    await expect(
      asTenant(B, (db) => db.query("update app.menu_items set tenant_id = $1 where id = $2", [A, B_ITEM])),
    ).rejects.toThrow(/row-level security/);
  });

  it("writes without tenant context are rejected", async () => {
    await expect(app.query(newItem(A, A_CATEGORY, "x-no-context"))).rejects.toThrow(/row-level security/);
  });

  it("the runtime cannot delete catalog rows", async () => {
    await expect(asTenant(A, (db) => db.query("delete from app.menu_items"))).rejects.toThrow(/permission denied/);
    await expect(asTenant(A, (db) => db.query("delete from app.item_variants"))).rejects.toThrow(/permission denied/);
  });

  it("option groups: each tenant sees only its own; A cannot link, add to or change B's", async () => {
    const B_GROUP = "00000000-0000-4000-9200-0000000000b1";
    for (const table of ["modifier_groups", "modifier_options", "item_modifier_groups"]) {
      const a = await asTenant(A, async (db) => (await db.query(`select tenant_id from app.${table}`)).rows);
      const b = await asTenant(B, async (db) => (await db.query(`select distinct tenant_id from app.${table}`)).rows);
      expect(a, table).toEqual([]);
      expect(b, table).toEqual([{ tenant_id: B }]);
    }
    const A_ITEM = "00000000-0000-4000-9000-0000000000a1";
    // A's item with B's group, and an option in B's group: composite FKs reject both.
    await expect(asTenant(A, (db) => db.query(
      "insert into app.item_modifier_groups (tenant_id, item_id, group_id) values ($1, $2, $3)", [A, A_ITEM, B_GROUP],
    ))).rejects.toThrow(/foreign key/);
    await expect(asTenant(A, (db) => db.query(
      "insert into app.modifier_options (tenant_id, group_id, name) values ($1, $2, 'Bacon')", [A, B_GROUP],
    ))).rejects.toThrow(/foreign key/);
    const touched = await asTenant(A, async (db) => [
      (await db.query("update app.modifier_groups set name = 'x' where id = $1", [B_GROUP])).rowCount,
      (await db.query("delete from app.item_modifier_groups where group_id = $1", [B_GROUP])).rowCount,
    ]);
    expect(touched).toEqual([0, 0]);
    await expect(asTenant(A, (db) => db.query("delete from app.modifier_groups"))).rejects.toThrow(/permission denied/);
    await expect(asTenant(A, (db) => db.query("delete from app.modifier_options"))).rejects.toThrow(/permission denied/);
  });

  it("branding: each tenant sees only its own; A cannot read, create, change or publish B's", async () => {
    const a = await asTenant(A, async (db) => (await db.query("select tenant_id from app.branding")).rows);
    const b = await asTenant(B, async (db) => (await db.query("select tenant_id, published_json->>'brandName' as name from app.branding")).rows);
    expect(a).toEqual([]);
    expect(b).toEqual([{ tenant_id: B, name: "Test Pizza" }]);
    await expect(asTenant(A, (db) => db.query(
      "insert into app.branding (tenant_id, draft_json, updated_by) values ($1, '{}', $1)", [B],
    ))).rejects.toThrow(/row-level security/);
    const touched = await asTenant(A, async (db) =>
      (await db.query("update app.branding set published_json = '{}'::jsonb where tenant_id = $1", [B])).rowCount,
    );
    expect(touched).toBe(0);
    await expect(asTenant(B, (db) => db.query("delete from app.branding"))).rejects.toThrow(/permission denied/);
    // Only the listed columns can change: not the tenant or the creation time.
    await expect(asTenant(B, (db) => db.query("update app.branding set created_at = now()"))).rejects.toThrow(/permission denied/);
  });

  it("hours and closures: each tenant sees only its own; A cannot add to, change or delete B's", async () => {
    const B_BRANCH = "00000000-0000-4000-e000-0000000000b1";
    for (const table of ["branch_hours", "branch_closures"]) {
      const a = await asTenant(A, async (db) => (await db.query(`select tenant_id from app.${table} where tenant_id <> $1`, [A])).rows);
      const b = await asTenant(B, async (db) => (await db.query(`select distinct tenant_id from app.${table}`)).rows);
      expect(a, table).toEqual([]);
      expect(b, table).toEqual([{ tenant_id: B }]);
      // A's delete reaches none of B's rows.
      const deleted = await asTenant(A, async (db) => (await db.query(`delete from app.${table} where branch_id = $1`, [B_BRANCH])).rowCount);
      expect(deleted, table).toBe(0);
    }
    // A's own row on B's branch: the composite foreign key refuses it.
    await expect(asTenant(A, (db) => db.query(
      "insert into app.branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at) values ($1, $2, 1, '09:00', '10:00')", [A, B_BRANCH],
    ))).rejects.toThrow(/foreign key/);
    await expect(asTenant(A, (db) => db.query(
      "insert into app.branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at) values ($1, $2, 1, '09:00', '10:00')", [B, B_BRANCH],
    ))).rejects.toThrow(/row-level security/);
    // Rows are replaced, never changed in place.
    await expect(asTenant(B, (db) => db.query("update app.branch_hours set opens_at = '08:00'"))).rejects.toThrow(/permission denied/);
    await expect(asTenant(B, (db) => db.query("update app.branch_closures set reason = 'x'"))).rejects.toThrow(/permission denied/);
  });

  it("inventory: each tenant sees only its own; A cannot add stock to B's ingredient or branch, or change B's", async () => {
    const B_BRANCH = "00000000-0000-4000-e000-0000000000b1";
    const B_CHEESE = "00000000-0000-4000-9600-0000000000b1";
    const A_BRANCH = (await asTenant(A, async (db) => (await db.query("select id from app.branches order by created_at limit 1")).rows[0].id)) as string;
    for (const table of ["ingredients", "ingredient_stock", "stock_movements"]) {
      const a = await asTenant(A, async (db) => (await db.query(`select tenant_id from app.${table} where tenant_id <> $1`, [A])).rows);
      const b = await asTenant(B, async (db) => (await db.query(`select distinct tenant_id from app.${table}`)).rows);
      expect(a, table).toEqual([]);
      expect(b, table).toEqual([{ tenant_id: B }]);
    }
    // A's updates reach none of B's rows.
    const changed = await asTenant(A, async (db) => [
      (await db.query("update app.ingredients set name = 'Taken' where id = $1", [B_CHEESE])).rowCount,
      (await db.query("update app.ingredient_stock set quantity = 0 where ingredient_id = $1", [B_CHEESE])).rowCount,
    ]);
    expect(changed).toEqual([0, 0]);
    // A's own stock row for B's ingredient, or on B's branch: the composite foreign keys refuse it.
    await expect(asTenant(A, (db) => db.query(
      "insert into app.ingredient_stock (tenant_id, branch_id, ingredient_id) values ($1, $2, $3)", [A, A_BRANCH, B_CHEESE],
    ))).rejects.toThrow(/foreign key/);
    await expect(asTenant(A, async (db) => {
      const { rows: [i] } = await db.query("insert into app.ingredients (tenant_id, name, unit) values ($1, 'Iso test', 'g') returning id", [A]);
      await db.query("insert into app.ingredient_stock (tenant_id, branch_id, ingredient_id) values ($1, $2, $3)", [A, B_BRANCH, i.id]);
    })).rejects.toThrow(/foreign key/);
    await expect(asTenant(A, (db) => db.query(
      "insert into app.ingredients (tenant_id, name, unit) values ($1, 'For B', 'g')", [B],
    ))).rejects.toThrow(/row-level security/);
    // The stock history is permanent: never changed or deleted, even by its own business.
    await expect(asTenant(B, (db) => db.query("update app.stock_movements set quantity = 1"))).rejects.toThrow(/permission denied/);
    await expect(asTenant(B, (db) => db.query("delete from app.stock_movements"))).rejects.toThrow(/permission denied/);
    await expect(asTenant(B, (db) => db.query("delete from app.ingredient_stock"))).rejects.toThrow(/permission denied/);
    await expect(asTenant(B, (db) => db.query("delete from app.ingredients"))).rejects.toThrow(/permission denied/);
    await expect(asTenant(B, (db) => db.query("update app.ingredients set unit = 'ml'"))).rejects.toThrow(/permission denied/);
  });

  it("orders: each tenant sees only its own; A cannot place one on B's branch, for B, or change B's", async () => {
    const A_BRANCH = "00000000-0000-4000-e000-0000000000a1";
    const B_BRANCH = "00000000-0000-4000-e000-0000000000b1";
    const newOrder = (tenantId: string, branchId: string, n: number) => ({
      text: `insert into app.orders (tenant_id, branch_id, order_number, fulfillment_type, status, currency,
                                     subtotal_minor, total_minor, customer_snapshot)
             values ($1, $2, $3, 'pickup', 'placed', 'USD', 100, 100, '{"name":"Fake"}') returning id`,
      values: [tenantId, branchId, n],
    });
    const { rows: [bOrder] } = await owner.query(newOrder(B, B_BRANCH, 900001));
    await owner.query(
      `insert into app.order_items (tenant_id, order_id, menu_item_id, name_snapshot, base_price_minor, unit_price_minor, quantity, line_total_minor)
       values ($1, $2, $3, 'Fake', 100, 100, 1, 100)`, [B, bOrder.id, B_ITEM]);
    await owner.query("insert into app.payments (tenant_id, order_id, method, amount_minor, currency) values ($1, $2, 'cash', 100, 'USD')", [B, bOrder.id]);

    for (const table of ["orders", "order_items", "payments"]) {
      const a = await asTenant(A, async (db) => (await db.query(`select tenant_id from app.${table} where tenant_id <> $1`, [A])).rows);
      expect(a, table).toEqual([]);
    }
    expect(await asTenant(A, async (db) => (await db.query("select id from app.orders where id = $1", [bOrder.id])).rows)).toEqual([]);
    // A's own order on B's branch, or an item line pointing at B's order or menu item: composite foreign keys refuse.
    await expect(asTenant(A, (db) => db.query(newOrder(A, B_BRANCH, 900002)))).rejects.toThrow(/foreign key/);
    await expect(asTenant(A, (db) => db.query(
      `insert into app.order_items (tenant_id, order_id, menu_item_id, name_snapshot, base_price_minor, unit_price_minor, quantity, line_total_minor)
       values ($1, $2, null, 'Fake', 100, 100, 1, 100)`, [A, bOrder.id]))).rejects.toThrow(/foreign key/);
    await expect(asTenant(A, async (db) => {
      const { rows: [mine] } = await db.query(newOrder(A, A_BRANCH, 900003));
      await db.query(
        `insert into app.order_items (tenant_id, order_id, menu_item_id, name_snapshot, base_price_minor, unit_price_minor, quantity, line_total_minor)
         values ($1, $2, $3, 'Fake', 100, 100, 1, 100)`, [A, mine.id, B_ITEM]);
    })).rejects.toThrow(/foreign key/);
    // An order for B written while acting as A: row-level security refuses.
    await expect(asTenant(A, (db) => db.query(newOrder(B, B_BRANCH, 900004)))).rejects.toThrow(/row-level security/);
    // Nobody can rewrite or delete an order's money: only status, version and payment status
    // change on orders, and only a payment's status and who/when (staff services, slices 3-4).
    await expect(asTenant(B, (db) => db.query("update app.orders set total_minor = 1"))).rejects.toThrow(/permission denied/);
    await expect(asTenant(B, (db) => db.query("delete from app.orders"))).rejects.toThrow(/permission denied/);
    await expect(asTenant(B, (db) => db.query("update app.payments set amount_minor = 1"))).rejects.toThrow(/permission denied/);
    await expect(asTenant(B, (db) => db.query("update app.order_tracking_tokens set revoked_at = now()"))).rejects.toThrow(/permission denied/);
  });

  it("sizes: each tenant sees only its own, and A cannot add a size to B's item", async () => {
    const a = await asTenant(A, async (db) => (await db.query("select id from app.item_variants")).rows);
    const b = await asTenant(B, async (db) => (await db.query("select name from app.item_variants order by sort_order")).rows);
    expect(a).toEqual([]);
    expect(b.map((r) => r.name)).toEqual(["Small", "Large"]);

    const addSize = (tenantId: string) => ({
      text: "insert into app.item_variants (tenant_id, item_id, name, price_delta_minor) values ($1, $2, 'Huge', 100)",
      values: [tenantId, B_ITEM],
    });
    await expect(asTenant(A, (db) => db.query(addSize(A)))).rejects.toThrow(/foreign key/);
    await expect(asTenant(A, (db) => db.query(addSize(B)))).rejects.toThrow(/row-level security/);
    const changed = await asTenant(A, async (db) =>
      (await db.query("update app.item_variants set price_delta_minor = 0 where item_id = $1", [B_ITEM])).rowCount,
    );
    expect(changed).toBe(0);
  });

  it("a valid write inside the tenant works and is rolled back on error", async () => {
    await expect(
      asTenant(A, async (db) => {
        await db.query(newItem(A, A_CATEGORY, "x-rolled-back"));
        throw new Error("abort");
      }),
    ).rejects.toThrow("abort");
    const { rows } = await owner.query("select count(*)::int as n from app.menu_items where slug = 'x-rolled-back'");
    expect(rows[0].n).toBe(0);
  });
});

describe("plane separation", () => {
  it("the app runtime cannot read the control plane", async () => {
    await expect(app.query("select * from platform.tenants")).rejects.toThrow(/permission denied/);
  });

  it("the platform runtime cannot read business data", async () => {
    await expect(platform.query("select * from app.menu_items")).rejects.toThrow(/permission denied/);
  });
});

describe("Supabase Data API", () => {
  const status = JSON.parse(execFileSync("pnpm", ["exec", "supabase", "status", "-o", "json"], { encoding: "utf8" }));
  const apiUrl: string = status.API_URL;
  const key: string = status.PUBLISHABLE_KEY ?? status.ANON_KEY;

  it.each(["app", "platform"])("cannot reach the %s schema with the public key", async (schema) => {
    const res = await fetch(`${apiUrl}/rest/v1/tenants?select=*`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Accept-Profile": schema },
    });
    expect(res.ok).toBe(false);
    // PGRST106 = schema not exposed. A wrong key would give a different error.
    expect((await res.json()).code).toBe("PGRST106");
  });
});

describe("schema guard (fails when a new table skips the rules)", () => {
  it("every app table has forced RLS, tenant_id and a policy; no grants to browser roles", async () => {
    const { rows } = await owner.query(`
      select c.relname,
             c.relrowsecurity and c.relforcerowsecurity as rls,
             exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and a.attnotnull) as tenant_col,
             exists (select 1 from pg_policies p where p.schemaname = 'app' and p.tablename = c.relname) as policy,
             (select count(*) from information_schema.role_table_grants g
               where g.table_schema = 'app' and g.table_name = c.relname
                 and g.grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC'))::int as browser_grants
      from pg_class c where c.relnamespace = 'app'::regnamespace and c.relkind = 'r'`);
    for (const r of rows) {
      expect(r.rls, r.relname).toBe(true);
      expect(r.policy, r.relname).toBe(true);
      expect(r.browser_grants, r.relname).toBe(0);
      if (r.relname !== "tenants") expect(r.tenant_col, r.relname).toBe(true);
    }
  });

  it("every platform table has forced RLS and no grants to browser roles", async () => {
    const { rows } = await owner.query(`
      select c.relname, c.relrowsecurity and c.relforcerowsecurity as rls,
             (select count(*) from information_schema.role_table_grants g
               where g.table_schema = 'platform' and g.table_name = c.relname
                 and g.grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC'))::int as browser_grants
      from pg_class c where c.relnamespace = 'platform'::regnamespace and c.relkind = 'r'`);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(r.rls, r.relname).toBe(true);
      expect(r.browser_grants, r.relname).toBe(0);
    }
  });
});

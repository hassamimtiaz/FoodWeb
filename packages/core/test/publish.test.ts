// The publish checklist and publishing (spec 8.2, 8.3; M3 FE-002), as the runtime roles.
// Publishing changes a business for good, so every test builds its own fresh business in
// Setting up (created by the fixture platform owner, so the fixture cleanup removes it).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import {
  PUBLISH_CONFIRMATION, createDeploymentRouter, getLaunchChecklist, publishStorefront, requireTenantAccess,
  resolvePrincipal, resolveSite, type TenantContext,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 4 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 4 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 2 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const DEPLOYMENT = "00000000-0000-4000-c000-000000000001";
const deps = { platform, router: createDeploymentRouter({ [DEPLOYMENT]: app }) };
const ISSUER = "http://127.0.0.1:54321/auth/v1";
const PLATFORM_OWNER = "00000000-0000-4000-d000-000000000001";
const GRILL = "00000000-0000-4000-a000-00000000000a";
// Accounts no other database test lists the businesses of (tests run in parallel).
const PEOPLE = {
  owner: { n: "11", email: "owner.bakery@example.test", role: "owner" },
  admin: { n: "12", email: "admin.bakery@example.test", role: "admin" },
  kitchen: { n: "07", email: "kitchen.grill@example.test", role: "kitchen" },
} as const;
const THEME = '{"schemaVersion":1,"brandName":"Launch Test","tagline":"","template":"modern","primaryColor":"#B91C1C","secondaryColor":"#111111","backgroundColor":"#FFFFFF","font":"inter","radius":"small"}';

type Business = { id: string; slug: string; branchId: string; itemId: string; ctx: (who?: keyof typeof PEOPLE) => Promise<TenantContext> };

/** A business in Setting up that passes every required check (and none of the recommended ones). */
async function readyBusiness(): Promise<Business> {
  const slug = `launch-${randomUUID().slice(0, 8)}`;
  const { rows: [t] } = await owner.query<{ id: string }>(
    `insert into platform.tenants (name, slug, deployment_id, status, created_by)
     values ('Launch Test', $1, $2, 'onboarding', $3) returning id`,
    [slug, DEPLOYMENT, PLATFORM_OWNER]);
  const id = t!.id;
  await owner.query(
    `insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary, verified_at)
     values ($1, $2, 'platform_subdomain', 'active', true, true, now())`, [id, `${slug}.localhost`]);
  for (const p of Object.values(PEOPLE)) {
    await owner.query(
      `insert into platform.tenant_memberships (tenant_id, identity_id, role, scope, status) values ($1, $2, $3, 'all', 'active')`,
      [id, `00000000-0000-4000-d000-0000000000${p.n}`, p.role]);
  }
  const branchId = randomUUID();
  const categoryId = randomUUID();
  const itemId = randomUUID();
  await owner.query("insert into app.tenants (id) values ($1)", [id]);
  await owner.query("insert into app.business_settings (tenant_id, currency, timezone, contact_phone) values ($1, 'PKR', 'Asia/Karachi', '+92 300 1234567')", [id]);
  await owner.query(
    `insert into app.branding (tenant_id, draft_json, draft_revision, published_json, published_revision, published_at, published_by, updated_by)
     values ($1, $2, 1, $2, 1, now(), $1, $1)`, [id, THEME]);
  await owner.query(
    "insert into app.branches (tenant_id, id, name, slug, address, pickup_enabled) values ($1, $2, 'Main', 'main', '1 Fake Street', true)",
    [id, branchId]);
  await owner.query(
    "insert into app.branch_hours (tenant_id, branch_id, weekday, opens_at, closes_at, closes_next_day) values ($1, $2, 1, '11:00', '22:00', false)",
    [id, branchId]);
  await owner.query("insert into app.categories (tenant_id, id, name, slug, published, sort_order) values ($1, $2, 'Mains', 'mains', true, 10)", [id, categoryId]);
  await owner.query(
    `insert into app.menu_items (tenant_id, id, category_id, name, slug, base_price_minor, published, sort_order)
     values ($1, $2, $3, 'Fake Dish', 'fake-dish', 50000, true, 10)`, [id, itemId, categoryId]);

  const ctx = async (who: keyof typeof PEOPLE = "owner") => {
    const p = PEOPLE[who];
    const principal = await resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-0000000000${p.n}`, email: p.email });
    return requireTenantAccess(platform, principal, id);
  };
  return { id, slug, branchId, itemId, ctx };
}

const failing = async (b: Business) =>
  (await getLaunchChecklist(deps, await b.ctx())).checks.filter((c) => c.required && !c.ok).map((c) => c.key);
const status = async (id: string) =>
  (await owner.query<{ status: string }>("select status from platform.tenants where id = $1", [id])).rows[0]!.status;

describe("the checklist", () => {
  it("passes when everything required is in place, and lists the recommendations", async () => {
    const b = await readyBusiness();
    const list = await getLaunchChecklist(deps, await b.ctx());
    expect(list).toMatchObject({ status: "onboarding", ready: true, canPublish: true, currency: "PKR", timeZone: "Asia/Karachi", storefrontHost: `${b.slug}.localhost` });
    expect(list.checks.filter((c) => !c.required).map((c) => [c.key, c.ok])).toEqual([["logo", false], ["photos", false], ["email", false]]);
    expect(list.checks.find((c) => c.key === "menu")?.detail).toBe("1 item on sale.");
  });

  it("each required check fails on its own", async () => {
    const cases: [string, (b: Business) => Promise<unknown>][] = [
      ["branding", (b) => owner.query("update app.branding set published_json = null, published_revision = null, published_at = null, published_by = null where tenant_id = $1", [b.id])],
      ["contact", (b) => owner.query("update app.business_settings set contact_phone = '  ', contact_whatsapp = null where tenant_id = $1", [b.id])],
      ["branches", (b) => owner.query("update app.branches set address = null where tenant_id = $1", [b.id])],
      ["branches", (b) => owner.query("delete from app.branch_hours where tenant_id = $1", [b.id])],
      ["branches", (b) => owner.query("update app.branches set pickup_enabled = false, delivery_enabled = false where tenant_id = $1", [b.id])],
      ["branches", (b) => owner.query("update app.branches set active = false where tenant_id = $1", [b.id])],
      ["menu", (b) => owner.query("update app.menu_items set available = false where tenant_id = $1", [b.id])],
      ["menu", (b) => owner.query("update app.menu_items set published = false where tenant_id = $1", [b.id])],
      ["menu", (b) => owner.query("update app.menu_items set archived_at = now() where tenant_id = $1", [b.id])],
      ["menu", (b) => owner.query("update app.categories set published = false where tenant_id = $1", [b.id])],
      ["menu", (b) => owner.query("update app.menu_items set base_price_minor = 0 where tenant_id = $1", [b.id])],
      ["address", (b) => owner.query("update platform.tenant_domains set status = 'disabled' where tenant_id = $1", [b.id])],
    ];
    for (const [key, breakIt] of cases) {
      const b = await readyBusiness();
      await breakIt(b);
      expect(await failing(b), `${key}: ${breakIt.toString()}`).toEqual([key]);
    }
  });

  it("explains what a branch is missing", async () => {
    const b = await readyBusiness();
    await owner.query("update app.branches set address = null, pickup_enabled = false where tenant_id = $1", [b.id]);
    const branches = (await getLaunchChecklist(deps, await b.ctx())).checks.find((c) => c.key === "branches");
    expect(branches?.detail).toBe("Main needs an address, pickup or delivery.");
  });

  it("counts sizes: a free item with a priced size can be sold, disabled sizes don't count", async () => {
    const b = await readyBusiness();
    await owner.query("update app.menu_items set base_price_minor = 0 where tenant_id = $1", [b.id]);
    const sizeId = randomUUID();
    await owner.query(
      "insert into app.item_variants (tenant_id, id, item_id, name, price_delta_minor, sort_order) values ($1, $2, $3, 'Large', 30000, 10)",
      [b.id, sizeId, b.itemId]);
    expect(await failing(b)).toEqual([]);
    await owner.query("update app.item_variants set enabled = false where tenant_id = $1", [b.id]);
    expect(await failing(b)).toEqual(["menu"]); // only disabled sizes: the item's own price (0) counts
    await owner.query("update app.menu_items set base_price_minor = 100 where tenant_id = $1", [b.id]);
    await owner.query("update app.item_variants set enabled = true, price_delta_minor = -100 where tenant_id = $1", [b.id]);
    expect(await failing(b)).toEqual(["menu"]); // every enabled size is free
  });

  it("is for owners and admins only; admins can't publish", async () => {
    const b = await readyBusiness();
    expect((await getLaunchChecklist(deps, await b.ctx("admin"))).canPublish).toBe(false);
    await expect(getLaunchChecklist(deps, await b.ctx("kitchen"))).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("never counts another business's data", async () => {
    const b = await readyBusiness();
    // Move this business's only item away: Test Grill's menu must not make up for it.
    await owner.query("update app.menu_items set published = false where tenant_id = $1", [b.id]);
    expect(await failing(b)).toEqual(["menu"]);
    const grillItems = await owner.query("select count(*)::int as n from app.menu_items where tenant_id = $1 and published", [GRILL]);
    expect(grillItems.rows[0].n).toBeGreaterThan(0);
  });
});

describe("publishing", () => {
  it("opens the storefront, records who and what they agreed to, and turns on public_enabled", async () => {
    const b = await readyBusiness();
    const ctx = await b.ctx();
    const before = (await owner.query<{ routing_revision: string }>("select routing_revision from platform.tenants where id = $1", [b.id])).rows[0]!;
    expect(await publishStorefront(deps, ctx, { confirmed: true })).toEqual({ alreadyActive: false });

    const { rows: [t] } = await owner.query(
      "select status, status_changed_by, status_changed_at, routing_revision from platform.tenants where id = $1", [b.id]);
    expect(t).toMatchObject({ status: "active", status_changed_by: ctx.actorId });
    expect(t.status_changed_at).toBeInstanceOf(Date);
    expect(Number(t.routing_revision)).toBe(Number(before.routing_revision) + 1);
    expect((await resolveSite(platform, `${b.slug}.localhost`))?.status).toBe("active");

    const { rows: audit } = await owner.query(
      "select actor_id, action, result, metadata_redacted from platform.platform_audit_logs where tenant_id = $1 and action = 'tenant.publish'", [b.id]);
    expect(audit).toEqual([{
      actor_id: ctx.actorId, action: "tenant.publish", result: "success",
      metadata_redacted: { from: "onboarding", to: "active", confirmation: PUBLISH_CONFIRMATION.version, recommendedMissing: "logo,photos,email" },
    }]);
    const { rows: [s] } = await owner.query("select public_enabled, ordering_enabled from app.business_settings where tenant_id = $1", [b.id]);
    expect(s).toEqual({ public_enabled: true, ordering_enabled: false });
  });

  it("publishing again changes nothing", async () => {
    const b = await readyBusiness();
    await publishStorefront(deps, await b.ctx(), { confirmed: true });
    expect(await publishStorefront(deps, await b.ctx(), { confirmed: true })).toEqual({ alreadyActive: true });
    const { rows } = await owner.query("select count(*)::int as n from platform.platform_audit_logs where tenant_id = $1 and action = 'tenant.publish'", [b.id]);
    expect(rows[0].n).toBe(1);
  });

  it("two publishes at once: one opens the storefront, the other finds it open", async () => {
    const b = await readyBusiness();
    const [c1, c2] = await Promise.all([b.ctx(), b.ctx()]);
    const results = await Promise.all([publishStorefront(deps, c1, { confirmed: true }), publishStorefront(deps, c2, { confirmed: true })]);
    expect(results.map((r) => r.alreadyActive).sort()).toEqual([false, true]);
    expect(await status(b.id)).toBe("active");
  });

  it("is refused with what's missing, and without the confirmation", async () => {
    const b = await readyBusiness();
    await owner.query("update app.business_settings set contact_phone = null where tenant_id = $1", [b.id]);
    await owner.query("update app.menu_items set available = false where tenant_id = $1", [b.id]);
    await expect(publishStorefront(deps, await b.ctx(), { confirmed: true })).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      message: "Finish these steps first: add a phone or whatsapp number; add an item customers can order.",
    });
    const ready = await readyBusiness();
    await expect(publishStorefront(deps, await ready.ctx(), { confirmed: false })).rejects.toMatchObject({
      code: "VALIDATION_FAILED", fields: { confirmed: "Tick the box to confirm." },
    });
    expect([await status(b.id), await status(ready.id)]).toEqual(["onboarding", "onboarding"]);
  });

  it("only the owner may publish", async () => {
    const b = await readyBusiness();
    for (const who of ["admin", "kitchen"] as const) {
      await expect(publishStorefront(deps, await b.ctx(who), { confirmed: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
    expect(await status(b.id)).toBe("onboarding");
  });

  it("a business suspended after the page was opened isn't published", async () => {
    const b = await readyBusiness();
    const ctx = await b.ctx(); // still says onboarding
    await owner.query("update platform.tenants set status = 'suspended' where id = $1", [b.id]);
    await expect(publishStorefront(deps, ctx, { confirmed: true })).rejects.toMatchObject({
      code: "VALIDATION_FAILED", message: "This business can't be published while it's suspended.",
    });
    expect(await status(b.id)).toBe("suspended");
  });
});

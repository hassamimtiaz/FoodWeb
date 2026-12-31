// Business status changes (spec 8.2, 12.4) and the platform audit log (13.1), as the platform
// runtime role. Uses businesses created here (removed by the fixture cleanup) and the fixture
// Test Cafe, never Test Grill or Test Pizza, which other suites use at the same time.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import {
  allowedStatusActions, changeTenantStatus, createBusiness, createDeploymentRouter, getTenantForPlatform,
  listMemberships, listPlatformAudit, requireTenantAccess, resolvePrincipal, type OnboardingDeps, type TenantStatus,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 6 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 2 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 2 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const ISSUER = "http://127.0.0.1:54321/auth/v1";
const SHARED_POOL = "00000000-0000-4000-c000-000000000001";
const onboarding: OnboardingDeps = {
  platform, router: createDeploymentRouter({ [SHARED_POOL]: app }), deploymentId: SHARED_POOL, baseDomain: "localhost", staffHosts: ["admin.localhost", "platform.localhost"],
};
const operator = () =>
  resolvePrincipal(platform, { issuer: ISSUER, subject: "00000000-0000-4000-b000-000000000001", email: "platform@example.test" });
const ownerOfGrill = () =>
  resolvePrincipal(platform, { issuer: ISSUER, subject: "00000000-0000-4000-b000-000000000002", email: "owner.grill@example.test" });

/** A business that finished setup ("onboarding"), optionally forced to another status. */
async function business(status?: TenantStatus) {
  const slug = `s${randomUUID().slice(0, 8)}`;
  const { tenantId } = await createBusiness(onboarding, await operator(), {
    name: "Status Test", slug, ownerEmail: "x.status@example.test", currency: "PKR", timezone: "Asia/Karachi",
  }, randomUUID());
  if (status) await owner.query("update platform.tenants set status = $2 where id = $1", [tenantId, status]);
  return { tenantId, slug };
}
const row = async (id: string) =>
  (await owner.query("select status, status_reason, status_changed_by, routing_revision from platform.tenants where id = $1", [id])).rows[0];

describe("changeTenantStatus", () => {
  it("suspends an active business with a reason, then resumes it", async () => {
    const op = await operator();
    const { tenantId } = await business("active");
    const before = await row(tenantId);

    expect(await changeTenantStatus(platform, op, tenantId, "suspend", { expectedStatus: "active", reason: "  Unpaid invoice  " }))
      .toEqual({ status: "suspended" });
    const suspended = await row(tenantId);
    expect(suspended).toMatchObject({ status: "suspended", status_reason: "Unpaid invoice", status_changed_by: op.identityId });
    expect(Number(suspended.routing_revision)).toBe(Number(before.routing_revision) + 1);

    const detail = await getTenantForPlatform(platform, op, tenantId);
    expect(detail.statusChange).toMatchObject({ reason: "Unpaid invoice", byEmail: "platform@example.test" });
    expect(detail.statusChange?.at).toBeInstanceOf(Date);

    expect(await changeTenantStatus(platform, op, tenantId, "resume", { expectedStatus: "suspended" })).toEqual({ status: "active" });
    expect(await row(tenantId)).toMatchObject({ status: "active", status_reason: null });

    const { entries } = await listPlatformAudit(platform, op, { tenantId, action: "tenant" });
    expect(entries.slice(0, 2).map((e) => [e.action, e.metadata])).toEqual([
      ["tenant.resume", { from: "suspended", to: "active", reason: null }],
      ["tenant.suspend", { from: "active", to: "suspended", reason: "Unpaid invoice" }],
    ]);
  });

  it("keeps staff access while suspended, and removes it when archived", async () => {
    const op = await operator();
    const cafe = "00000000-0000-4000-a000-00000000000c";
    const cafeOwner = await resolvePrincipal(platform, { issuer: ISSUER, subject: "00000000-0000-4000-b000-000000000010", email: "owner.cafe@example.test" });

    await changeTenantStatus(platform, op, cafe, "suspend", { expectedStatus: "active", reason: "Status test" });
    try {
      await expect(requireTenantAccess(platform, cafeOwner, cafe)).resolves.toMatchObject({ tenantStatus: "suspended" });
      expect((await listMemberships(platform, cafeOwner)).map((m) => m.tenantId)).toContain(cafe);
    } finally {
      await changeTenantStatus(platform, op, cafe, "resume", { expectedStatus: "suspended" });
    }

    const { tenantId, slug } = await business();
    const { rows: [{ id: invite }] } = await owner.query(
      `insert into platform.invitations (tenant_id, intended_email, target_role, token_hash, expires_at)
       values ($1, 'x.status@example.test', 'owner', encode(sha256(gen_random_uuid()::text::bytea), 'hex'), now() + interval '1 day')
       returning id`, [tenantId]);
    await owner.query(
      `insert into platform.tenant_memberships (tenant_id, identity_id, role, scope, status) values ($1, $2, 'owner', 'all', 'active')`,
      [tenantId, cafeOwner.identityId]);

    await changeTenantStatus(platform, op, tenantId, "archive", { expectedStatus: "onboarding", reason: "Created by mistake", confirmSlug: slug.toUpperCase() });
    expect((await row(tenantId)).status).toBe("archived");
    await expect(requireTenantAccess(platform, cafeOwner, tenantId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await listMemberships(platform, cafeOwner)).map((m) => m.tenantId)).not.toContain(tenantId);
    const { rows: [inv] } = await owner.query("select revoked_at from platform.invitations where id = $1", [invite]);
    expect(inv.revoked_at).toBeInstanceOf(Date);
    // The address stays taken: archived businesses keep their slug.
    await expect(createBusiness(onboarding, op, {
      name: "Reuse", slug, ownerEmail: "x@example.test", currency: "PKR", timezone: "Asia/Karachi",
    }, randomUUID())).rejects.toMatchObject({ fields: { slug: "That address is already taken." } });
  });

  it("allows only the spec's transitions", async () => {
    expect(allowedStatusActions("active")).toEqual(["suspend"]);
    expect(allowedStatusActions("suspended")).toEqual(["resume", "archive"]);
    expect(allowedStatusActions("onboarding")).toEqual(["archive"]);
    for (const s of ["provisioning", "provisioning_failed", "migrating", "archived"] as const) expect(allowedStatusActions(s)).toEqual([]);

    const op = await operator();
    const { tenantId } = await business(); // onboarding
    await expect(changeTenantStatus(platform, op, tenantId, "suspend", { expectedStatus: "onboarding", reason: "Nope" }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED", message: "A business that is onboarding can't be suspended." });
    await expect(changeTenantStatus(platform, op, tenantId, "resume", { expectedStatus: "onboarding" }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect((await row(tenantId)).status).toBe("onboarding");
  });

  it("refuses a stale page, a missing reason, a wrong confirmation, a server that isn't ready and non-owners", async () => {
    const op = await operator();
    const { tenantId, slug } = await business("active");

    await expect(changeTenantStatus(platform, op, tenantId, "suspend", { expectedStatus: "onboarding", reason: "Stale" }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringMatching(/changed since you opened/) });
    await expect(changeTenantStatus(platform, op, tenantId, "suspend", { expectedStatus: "active", reason: " a " }))
      .rejects.toMatchObject({ code: "VALIDATION_FAILED", fields: { reason: expect.stringMatching(/at least 3/) } });
    await expect(changeTenantStatus(platform, op, tenantId, "suspend", { expectedStatus: "active", reason: "x".repeat(501) }))
      .rejects.toMatchObject({ fields: { reason: expect.stringMatching(/under 500/) } });
    await expect(changeTenantStatus(platform, await ownerOfGrill(), tenantId, "suspend", { expectedStatus: "active", reason: "Hi" + "!" }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(changeTenantStatus(platform, op, randomUUID(), "suspend", { expectedStatus: "active", reason: "Missing" }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });

    await changeTenantStatus(platform, op, tenantId, "suspend", { expectedStatus: "active", reason: "Testing" });
    await expect(changeTenantStatus(platform, op, tenantId, "archive", { expectedStatus: "suspended", reason: "Closing", confirmSlug: "wrong" }))
      .rejects.toMatchObject({ fields: { confirmSlug: `Type ${slug} to confirm.` } });

    // Resume checks the business's server: a deployment that isn't ready blocks it. A separate
    // deployment row, so the shared one other suites use is never touched.
    const ref = `statustest${randomUUID().slice(0, 6)}`;
    const { rows: [dep] } = await owner.query(
      `insert into platform.deployments (name, kind, environment, project_ref, region, db_secret_ref, storage_secret_ref, schema_version, status)
       values ($1, 'shared', 'development', $1, 'local', 'env:none', 'env:none', 'local', 'draining') returning id`, [ref]);
    try {
      await owner.query("update platform.tenants set deployment_id = $2 where id = $1", [tenantId, dep.id]);
      await expect(changeTenantStatus(platform, op, tenantId, "resume", { expectedStatus: "suspended" }))
        .rejects.toMatchObject({ message: expect.stringMatching(/server isn't ready/) });
    } finally {
      await owner.query("update platform.tenants set deployment_id = $2 where id = $1", [tenantId, SHARED_POOL]);
      await owner.query("delete from platform.deployments where id = $1", [dep.id]);
    }
    expect((await row(tenantId)).status).toBe("suspended");
  });

  it("lets only one of two simultaneous changes win", async () => {
    const op = await operator();
    const { tenantId } = await business("active");
    const results = await Promise.allSettled([
      changeTenantStatus(platform, op, tenantId, "suspend", { expectedStatus: "active", reason: "First" }),
      changeTenantStatus(platform, op, tenantId, "suspend", { expectedStatus: "active", reason: "Second" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const { rows } = await owner.query(
      "select count(*)::int as n from platform.platform_audit_logs where tenant_id = $1 and action = 'tenant.suspend'", [tenantId]);
    expect(rows[0].n).toBe(1);
  });
});

describe("listPlatformAudit", () => {
  it("lists newest first with actor and business, filters by business and action family, and pages", async () => {
    const op = await operator();
    const { tenantId } = await business("active");
    for (const reason of ["One", "Two", "Three"]) {
      await changeTenantStatus(platform, op, tenantId, "suspend", { expectedStatus: "active", reason });
      await changeTenantStatus(platform, op, tenantId, "resume", { expectedStatus: "suspended" });
    }

    const all = await listPlatformAudit(platform, op, { tenantId });
    expect(all.entries.map((e) => e.action)).toEqual([
      "tenant.resume", "tenant.suspend", "tenant.resume", "tenant.suspend", "tenant.resume", "tenant.suspend",
      "tenant.provision", "tenant.create",
    ]);
    expect(all.entries[0]).toMatchObject({ actorEmail: "platform@example.test", tenantId, tenantName: "Status Test", result: "success" });
    expect(all.nextBefore).toBeNull();

    const page1 = await listPlatformAudit(platform, op, { tenantId, action: "tenant.suspend", limit: 2 });
    expect(page1.entries.map((e) => e.metadata.reason)).toEqual(["Three", "Two"]);
    const page2 = await listPlatformAudit(platform, op, { tenantId, action: "tenant.suspend", limit: 2, before: page1.nextBefore! });
    expect(page2.entries.map((e) => e.metadata.reason)).toEqual(["One"]);
    expect(page2.nextBefore).toBeNull();

    // A family matches its members only, not other actions sharing the prefix text.
    expect((await listPlatformAudit(platform, op, { tenantId, action: "tenant.sus" })).entries).toEqual([]);
  });

  it("matches nothing for invalid filters and is only for platform owners", async () => {
    const op = await operator();
    for (const filter of [{ tenantId: "nope" }, { action: "'; drop table x; --" }, { before: "abc" }]) {
      expect(await listPlatformAudit(platform, op, filter)).toEqual({ entries: [], nextBefore: null });
    }
    await expect(listPlatformAudit(platform, await ownerOfGrill())).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("database rules", () => {
  it("lets the platform runtime change only status columns on a business", async () => {
    const { tenantId } = await business();
    for (const set of ["name = 'Renamed'", "slug = 'renamed'", "deployment_id = gen_random_uuid()", "created_by = null"]) {
      await expect(platform.query(`update platform.tenants set ${set} where id = $1`, [tenantId])).rejects.toMatchObject({ code: "42501" });
    }
    await expect(platform.query("delete from platform.tenants where id = $1", [tenantId])).rejects.toMatchObject({ code: "42501" });
  });
});

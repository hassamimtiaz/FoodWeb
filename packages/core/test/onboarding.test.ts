// Onboarding (spec 16.2, M2 exit rule): create, replay, validation, failure and retry,
// as the runtime roles. Businesses made here are created by the test platform owner, so
// the fixture cleanup removes them after the run.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import {
  createBusiness, createDeploymentRouter, getTenantForPlatform, resolvePrincipal, retryProvisioning,
  type NewBusinessInput, type OnboardingDeps,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 4 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 4 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 2 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const ISSUER = "http://127.0.0.1:54321/auth/v1";
const SHARED_POOL = "00000000-0000-4000-c000-000000000001";
const B = "00000000-0000-4000-a000-00000000000b";
const deps: OnboardingDeps = { platform, router: createDeploymentRouter({ [SHARED_POOL]: app }), deploymentId: SHARED_POOL, baseDomain: "localhost", staffHosts: ["admin.localhost", "platform.localhost"] };
// A router that knows no deployment: the data-plane step fails.
const broken: OnboardingDeps = { ...deps, router: createDeploymentRouter({}) };

const operator = () =>
  resolvePrincipal(platform, { issuer: ISSUER, subject: "00000000-0000-4000-b000-000000000001", email: "platform@example.test" });
const ownerOfGrill = () =>
  resolvePrincipal(platform, { issuer: ISSUER, subject: "00000000-0000-4000-b000-000000000002", email: "owner.grill@example.test" });

const newSlug = () => `t${randomUUID().slice(0, 8)}`;
const input = (slug = newSlug()): NewBusinessInput => ({
  name: "  Onboarding Test  ", slug, ownerEmail: "New.Owner@Example.test", currency: "PKR", timezone: "Asia/Karachi",
});
const key = () => randomUUID();
const count = async (sql: string, params: unknown[]) => (await owner.query(sql, params)).rows[0].n as number;

async function dataPlaneCounts(tenantId: string) {
  return {
    tenants: await count("select count(*)::int as n from app.tenants where id = $1", [tenantId]),
    settings: await count("select count(*)::int as n from app.business_settings where tenant_id = $1", [tenantId]),
    branches: await count("select count(*)::int as n from app.branches where tenant_id = $1", [tenantId]),
    branding: await count("select count(*)::int as n from app.branding where tenant_id = $1", [tenantId]),
  };
}

describe("createBusiness", () => {
  it("creates the business, its data-plane rows and storefront address, then marks it setting up", async () => {
    const slug = newSlug();
    const result = await createBusiness(deps, await operator(), input(slug), key());
    expect(result).toMatchObject({ state: "succeeded", replayed: false });

    const { rows: [tenant] } = await owner.query("select name, slug, status from platform.tenants where id = $1", [result.tenantId]);
    expect(tenant).toEqual({ name: "Onboarding Test", slug, status: "onboarding" });

    const { rows: domains } = await owner.query(
      "select hostname, status, is_primary from platform.tenant_domains where tenant_id = $1", [result.tenantId]);
    expect(domains).toEqual([{ hostname: `${slug}.localhost`, status: "active", is_primary: true }]);

    expect(await dataPlaneCounts(result.tenantId)).toEqual({ tenants: 1, settings: 1, branches: 1, branding: 1 });
    // A default branding draft named after the business; nothing published.
    const { rows: [branding] } = await owner.query(
      "select draft_json->>'brandName' as name, draft_revision, published_json from app.branding where tenant_id = $1", [result.tenantId]);
    expect(branding).toEqual({ name: "Onboarding Test", draft_revision: 1, published_json: null });
    const { rows: [settings] } = await owner.query(
      "select currency, timezone, public_enabled from app.business_settings where tenant_id = $1", [result.tenantId]);
    expect(settings).toEqual({ currency: "PKR", timezone: "Asia/Karachi", public_enabled: false });

    const { rows: [job] } = await owner.query(
      "select state, input, completed_steps from platform.provisioning_jobs where id = $1", [result.jobId]);
    expect(job.state).toBe("succeeded");
    expect(job.input).toEqual({
      ownerEmail: "new.owner@example.test", currency: "PKR", timezone: "Asia/Karachi",
      hostname: `${slug}.localhost`, domainType: "platform_subdomain",
    });
    expect(Object.keys(job.completed_steps).sort()).toEqual(["activate", "data_plane", "domain", "health_check"]);

    const { rows: audit } = await owner.query(
      "select action, result from platform.platform_audit_logs where tenant_id = $1 order by id", [result.tenantId]);
    expect(audit).toEqual([{ action: "tenant.create", result: "success" }, { action: "tenant.provision", result: "success" }]);
  });

  it("returns the same business when the same request is sent again, even at the same time", async () => {
    const operatorP = await operator();
    const k = key();
    const slug = newSlug();
    const [a, b] = await Promise.all([createBusiness(deps, operatorP, input(slug), k), createBusiness(deps, operatorP, input(slug), k)]);
    const c = await createBusiness(deps, operatorP, input(slug), k);
    expect(new Set([a.tenantId, b.tenantId, c.tenantId]).size).toBe(1);
    expect(c.replayed).toBe(true);
    expect(await count("select count(*)::int as n from platform.tenants where slug = $1", [slug])).toBe(1);
    expect(await count("select count(*)::int as n from platform.provisioning_jobs where idempotency_key = $1", [k])).toBe(1);
  });

  it("refuses a taken or reserved address, with a message on that field", async () => {
    const op = await operator();
    await expect(createBusiness(deps, op, input("testgrill"), key())).rejects.toMatchObject({
      code: "VALIDATION_FAILED", fields: { slug: "That address is already taken." },
    });
    await expect(createBusiness(deps, op, input("admin"), key())).rejects.toMatchObject({
      code: "VALIDATION_FAILED", fields: { slug: expect.stringMatching(/reserved/) },
    });
  });

  it("validates every field before writing anything", async () => {
    const slug = newSlug();
    const error = await createBusiness(deps, await operator(), {
      name: " ", slug: "Bad--Slug", ownerEmail: "not-an-email", currency: "XYZ" as "PKR", timezone: "Mars/Olympus",
    }, key()).catch((e) => e);
    expect(error).toMatchObject({ code: "VALIDATION_FAILED" });
    expect(Object.keys(error.fields).sort()).toEqual(["currency", "name", "ownerEmail", "slug", "timezone"]);
    expect(await count("select count(*)::int as n from platform.tenants where slug = $1", [slug])).toBe(0);
  });

  it("is only for platform owners", async () => {
    await expect(createBusiness(deps, await ownerOfGrill(), input(), key())).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("failure and retry", () => {
  it("records a failed step safely, then a retry finishes without duplicates", async () => {
    const op = await operator();
    const slug = newSlug();
    // The address is free when the business is created (one already in use is refused up front,
    // see test/domains.test.ts). Setup stops at the data plane; meanwhile someone else takes the
    // address, so the retry gets past the data plane and fails at the domain step.
    const failed = await createBusiness(broken, op, input(slug), key());
    expect(failed.state).toBe("failed");
    await owner.query(
      `insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary)
       values ($1, $2, 'custom', 'pending', false, false)`, [B, `${slug}.localhost`]);
    expect(await retryProvisioning(deps, op, failed.jobId)).toMatchObject({ state: "failed" });
    const before = await getTenantForPlatform(platform, op, failed.tenantId);
    expect(before.status).toBe("provisioning_failed");
    expect(before.job).toMatchObject({
      state: "failed", step: "domain", retryable: true,
      error: `The address ${slug}.localhost belongs to another business.`,
    });
    expect(before.job?.steps.find((s) => s.step === "data_plane")?.completedAt).toBeInstanceOf(Date);

    await owner.query("delete from platform.tenant_domains where hostname = $1 and tenant_id = $2", [`${slug}.localhost`, B]);
    const retried = await retryProvisioning(deps, op, failed.jobId);
    expect(retried).toMatchObject({ tenantId: failed.tenantId, state: "succeeded" });

    const after = await getTenantForPlatform(platform, op, failed.tenantId);
    expect(after).toMatchObject({ status: "onboarding", primaryHost: `${slug}.localhost`, pendingOwnerEmail: "new.owner@example.test" });
    expect(after.job).toMatchObject({ state: "succeeded", attempt: 3, error: null, retryable: false });
    expect(await dataPlaneCounts(failed.tenantId)).toEqual({ tenants: 1, settings: 1, branches: 1, branding: 1 });
  });

  it("never shows database internals in the error", async () => {
    const failed = await createBusiness(broken, await operator(), input(), key());
    const detail = await getTenantForPlatform(platform, await operator(), failed.tenantId);
    expect(detail.job?.error).toBe("This business is temporarily unavailable.");
    expect(detail.job?.error).not.toMatch(/postgres|password|127\.0\.0\.1/);
  });

  it("lets only one of two simultaneous retries run", async () => {
    const op = await operator();
    const failed = await createBusiness(broken, op, input(), key());
    const results = await Promise.allSettled([retryProvisioning(deps, op, failed.jobId), retryProvisioning(deps, op, failed.jobId)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "VALIDATION_FAILED" } });
    expect(await dataPlaneCounts(failed.tenantId)).toEqual({ tenants: 1, settings: 1, branches: 1, branding: 1 });
  });

  it("refuses to retry a finished job, an unknown job, or for a non-owner", async () => {
    const op = await operator();
    const done = await createBusiness(deps, op, input(), key());
    await expect(retryProvisioning(deps, op, done.jobId)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(retryProvisioning(deps, op, randomUUID())).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(retryProvisioning(deps, await ownerOfGrill(), done.jobId)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("getTenantForPlatform", () => {
  it("is NOT_FOUND for unknown or malformed ids", async () => {
    const op = await operator();
    for (const id of [randomUUID(), "nope"]) {
      await expect(getTenantForPlatform(platform, op, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  });
});

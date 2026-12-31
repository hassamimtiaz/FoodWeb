// Storefront addresses chosen by the platform owner (ADR-024): at creation and changed later.
// Only businesses created here are changed (the fixture businesses' addresses stay), and the
// fixture cleanup removes them after the run.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import {
  changeStorefrontAddress, createBusiness, createDeploymentRouter, resolvePrincipal, resolveSite,
  type NewBusinessInput, type OnboardingDeps,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 4 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 4 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 2 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const ISSUER = "http://127.0.0.1:54321/auth/v1";
const SHARED_POOL = "00000000-0000-4000-c000-000000000001";
const GRILL = "00000000-0000-4000-a000-00000000000a";
const deps: OnboardingDeps = {
  platform, router: createDeploymentRouter({ [SHARED_POOL]: app }), deploymentId: SHARED_POOL,
  baseDomain: "localhost", staffHosts: ["admin.localhost", "platform.localhost"],
};
const operator = () =>
  resolvePrincipal(platform, { issuer: ISSUER, subject: "00000000-0000-4000-b000-000000000001", email: "platform@example.test" });
const ownerOfGrill = () =>
  resolvePrincipal(platform, { issuer: ISSUER, subject: "00000000-0000-4000-b000-000000000002", email: "owner.grill@example.test" });

const uid = () => randomUUID().slice(0, 8);
const input = (extra: Partial<NewBusinessInput> = {}): NewBusinessInput => ({
  name: "Domain Test", slug: `d${uid()}`, ownerEmail: "owner@example.test", currency: "PKR", timezone: "Asia/Karachi", ...extra,
});
const domains = async (tenantId: string) => (await owner.query(
  "select hostname, type, status, is_primary from platform.tenant_domains where tenant_id = $1 order by created_at, hostname",
  [tenantId],
)).rows;
const fields = (p: Promise<unknown>) => p.then(() => null, (e: { fields?: unknown }) => e.fields ?? e);

describe("choosing the address when creating a business", () => {
  it("a whole domain becomes the only storefront address, and the storefront opens on it", async () => {
    const domain = `shop-${uid()}.example.test`;
    const { tenantId, state } = await createBusiness(deps, await operator(), input({ addressType: "custom", domain: `https://${domain.toUpperCase()}/` }), randomUUID());
    expect(state).toBe("succeeded");
    expect(await domains(tenantId)).toEqual([{ hostname: domain, type: "custom", status: "active", is_primary: true }]);
    expect(await resolveSite(platform, domain)).toMatchObject({ tenantId, hostname: domain });
  });

  it("a subdomain is built from the name, as before", async () => {
    const slug = `d${uid()}`;
    const { tenantId } = await createBusiness(deps, await operator(), input({ slug, addressType: "subdomain" }), randomUUID());
    expect(await domains(tenantId)).toEqual([{ hostname: `${slug}.localhost`, type: "platform_subdomain", status: "active", is_primary: true }]);
  });

  it("refuses staff hosts, platform subdomains and another business's address before creating anything", async () => {
    const refusedSlug = `r${uid()}`;
    expect(await fields(createBusiness(deps, await operator(), input({ slug: refusedSlug, addressType: "custom", domain: "admin.localhost" }), randomUUID())))
      .toEqual({ domain: "That address is used by the platform itself." });
    expect(await fields(createBusiness(deps, await operator(), input({ addressType: "custom", domain: "x.localhost" }), randomUUID())))
      .toEqual({ domain: 'For an address ending in .localhost, choose "Subdomain" instead.' });
    expect(await fields(createBusiness(deps, await operator(), input({ addressType: "custom" }), randomUUID())))
      .toEqual({ domain: "Enter the domain, like restaurant.com." });
    expect(await fields(createBusiness(deps, await operator(), input({ addressType: "subdomain", slug: "testgrill" }), randomUUID())))
      .toMatchObject({ slug: expect.any(String) });
    expect((await owner.query("select count(*)::int as n from platform.tenants where slug = $1", [refusedSlug])).rows[0].n).toBe(0);
    const domain = `taken-${uid()}.example.test`;
    await createBusiness(deps, await operator(), input({ addressType: "custom", domain }), randomUUID());
    expect(await fields(createBusiness(deps, await operator(), input({ addressType: "custom", domain }), randomUUID())))
      .toEqual({ domain: "That address is already taken." });
    // Refused requests created nothing: only the one business above has this name.
    expect((await owner.query("select count(*)::int as n from platform.tenant_domains where hostname = $1", [domain])).rows[0].n).toBe(1);
  });
});

describe("changeStorefrontAddress", () => {
  it("switches to the new address, switches the old one off, bumps routing and audits it", async () => {
    const slug = `d${uid()}`;
    const { tenantId } = await createBusiness(deps, await operator(), input({ slug }), randomUUID());
    const revision = async () => Number((await owner.query("select routing_revision from platform.tenants where id = $1", [tenantId])).rows[0].routing_revision);
    const before = await revision();
    const domain = `new-${uid()}.example.test`;

    expect(await changeStorefrontAddress(deps, await operator(), tenantId, { kind: "custom", domain })).toEqual({ hostname: domain, changed: true });
    expect(await domains(tenantId)).toEqual([
      { hostname: `${slug}.localhost`, type: "platform_subdomain", status: "disabled", is_primary: false },
      { hostname: domain, type: "custom", status: "active", is_primary: true },
    ]);
    expect(await resolveSite(platform, `${slug}.localhost`)).toBeNull();
    expect(await resolveSite(platform, domain)).toMatchObject({ tenantId });
    expect(await revision()).toBe(before + 1);
    const { rows: [audit] } = await owner.query(
      "select action, metadata_redacted as metadata from platform.platform_audit_logs where tenant_id = $1 and action = 'tenant.domain.change'", [tenantId]);
    expect(audit).toEqual({ action: "tenant.domain.change", metadata: { from: `${slug}.localhost`, to: domain, type: "custom" } });

    // The same address again changes nothing; going back reuses the old row.
    expect(await changeStorefrontAddress(deps, await operator(), tenantId, { kind: "custom", domain })).toEqual({ hostname: domain, changed: false });
    await changeStorefrontAddress(deps, await operator(), tenantId, { kind: "subdomain", subdomain: slug });
    expect(await domains(tenantId)).toEqual([
      { hostname: `${slug}.localhost`, type: "platform_subdomain", status: "active", is_primary: true },
      { hostname: domain, type: "custom", status: "disabled", is_primary: false },
    ]);
  });

  it("never takes another business's address, even one it switched off", async () => {
    const { tenantId } = await createBusiness(deps, await operator(), input(), randomUUID());
    expect(await fields(changeStorefrontAddress(deps, await operator(), tenantId, { kind: "subdomain", subdomain: "testgrill" })))
      .toEqual({ subdomain: "That address is already taken." });
    const { tenantId: other } = await createBusiness(deps, await operator(), input(), randomUUID());
    const domain = `old-${uid()}.example.test`;
    await changeStorefrontAddress(deps, await operator(), other, { kind: "custom", domain });
    await changeStorefrontAddress(deps, await operator(), other, { kind: "custom", domain: `next-${uid()}.example.test` });
    expect(await fields(changeStorefrontAddress(deps, await operator(), tenantId, { kind: "custom", domain })))
      .toEqual({ domain: "That address is already taken." });
  });

  it("two changes at the same moment leave exactly one working address", async () => {
    const { tenantId } = await createBusiness(deps, await operator(), input(), randomUUID());
    const op = await operator();
    await Promise.all([
      changeStorefrontAddress(deps, op, tenantId, { kind: "custom", domain: `a-${uid()}.example.test` }),
      changeStorefrontAddress(deps, op, tenantId, { kind: "custom", domain: `b-${uid()}.example.test` }),
    ]);
    expect((await domains(tenantId)).filter((d) => d.status === "active" && d.is_primary)).toHaveLength(1);
  });

  it("is only for platform owners, for known businesses that aren't archived", async () => {
    const domain = `${uid()}.example.test`;
    await expect(changeStorefrontAddress(deps, await ownerOfGrill(), GRILL, { kind: "custom", domain })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(changeStorefrontAddress(deps, await operator(), randomUUID(), { kind: "custom", domain })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(changeStorefrontAddress(deps, await operator(), "not-a-uuid", { kind: "custom", domain })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const { tenantId } = await createBusiness(deps, await operator(), input(), randomUUID());
    await owner.query("update platform.tenants set status = 'archived' where id = $1", [tenantId]);
    await expect(changeStorefrontAddress(deps, await operator(), tenantId, { kind: "custom", domain }))
      .rejects.toMatchObject({ message: "An archived business can't get a new address." });
  });

  it("the platform login can switch addresses but not rewrite or delete them", async () => {
    const { tenantId } = await createBusiness(deps, await operator(), input(), randomUUID());
    await expect(platform.query("update platform.tenant_domains set hostname = 'x.example.test' where tenant_id = $1", [tenantId]))
      .rejects.toMatchObject({ code: "42501" });
    await expect(platform.query("delete from platform.tenant_domains where tenant_id = $1", [tenantId]))
      .rejects.toMatchObject({ code: "42501" });
  });
});

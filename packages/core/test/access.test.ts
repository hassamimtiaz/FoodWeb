// Identity, membership and access checks against the fixtures, as the runtime roles.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import {
  getBusinessSettings, createDeploymentRouter, listMemberships, listMenuItems, requirePermission, requireTenantAccess, resolvePrincipal,
  type Principal,
} from "../src";

const url = (user: string) => `postgresql://${user}@127.0.0.1:54322/postgres`;
const platform = new pg.Pool({ connectionString: url("platform_runtime_login:local-platform-runtime"), max: 2 });
const app = new pg.Pool({ connectionString: url("app_runtime_login:local-app-runtime"), max: 2 });
const owner = new pg.Pool({ connectionString: url("postgres:postgres"), max: 1 });
afterAll(() => Promise.all([platform.end(), app.end(), owner.end()]));

const ISSUER = "http://127.0.0.1:54321/auth/v1";
const SHARED_POOL = "00000000-0000-4000-c000-000000000001";
const router = createDeploymentRouter({ [SHARED_POOL]: app });
const A = "00000000-0000-4000-a000-00000000000a";
const B = "00000000-0000-4000-a000-00000000000b";
const user = (n: number, email: string) =>
  resolvePrincipal(platform, { issuer: ISSUER, subject: `00000000-0000-4000-b000-00000000000${n}`, email });

describe("resolvePrincipal", () => {
  it("finds the recorded identity and platform role", async () => {
    const p = await user(1, "platform@example.test");
    expect(p).toMatchObject({ identityId: "00000000-0000-4000-d000-000000000001", isPlatformOwner: true });
    expect((await user(2, "owner.grill@example.test")).isPlatformOwner).toBe(false);
  });

  it("records a new identity once, even when sign-ins race", async () => {
    const subject = randomUUID();
    const claims = { issuer: ISSUER, subject, email: "New.Person@Example.test" };
    const [a, b] = await Promise.all([resolvePrincipal(platform, claims), resolvePrincipal(platform, claims)]);
    expect(a.identityId).toBe(b.identityId);
    expect(a.email).toBe("new.person@example.test");
    const { rows } = await owner.query("select count(*)::int as n from platform.identities where auth_subject = $1", [subject]);
    expect(rows[0].n).toBe(1);
  });

  it("treats the same subject from another issuer as a different identity", async () => {
    const other = await resolvePrincipal(platform, {
      issuer: "https://evil.example/auth/v1", subject: "00000000-0000-4000-b000-000000000001", email: "platform@example.test",
    });
    expect(other.identityId).not.toBe("00000000-0000-4000-d000-000000000001");
    expect(other.isPlatformOwner).toBe(false);
  });

  it("refuses a disabled identity", async () => {
    const subject = randomUUID();
    const p = await resolvePrincipal(platform, { issuer: ISSUER, subject, email: null });
    await owner.query("update platform.identities set status = 'disabled' where id = $1", [p.identityId]);
    await expect(resolvePrincipal(platform, { issuer: ISSUER, subject, email: null })).rejects.toMatchObject({ code: "IDENTITY_DISABLED" });
  });
});

describe("memberships and tenant access", () => {
  it("a multi-business user lists and opens both businesses", async () => {
    const multi = await user(4, "multi@example.test");
    expect((await listMemberships(platform, multi)).map((m) => m.slug)).toEqual(["testgrill", "testpizza"]);
    await expect(requireTenantAccess(platform, multi, A)).resolves.toMatchObject({ role: "admin", allowedBranchIds: "all" });
    await expect(requireTenantAccess(platform, multi, B)).resolves.toMatchObject({ role: "admin" });
  });

  it("an owner of A gets NOT_FOUND for B", async () => {
    const ownerA = await user(2, "owner.grill@example.test");
    await expect(requireTenantAccess(platform, ownerA, B)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("platform owners get no implicit access to a business", async () => {
    const operator = await user(1, "platform@example.test");
    expect(await listMemberships(platform, operator)).toEqual([]);
    await expect(requireTenantAccess(platform, operator, A)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a disabled membership is refused and not listed", async () => {
    const disabled = await user(8, "disabled@example.test");
    expect(await listMemberships(platform, disabled)).toEqual([]);
    await expect(requireTenantAccess(platform, disabled, A)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("a branch manager is limited to their granted branch", async () => {
    const manager = await user(5, "manager.grill@example.test");
    const ctx = await requireTenantAccess(platform, manager, A);
    expect(ctx.allowedBranchIds).toEqual(["00000000-0000-4000-e000-0000000000a2"]);
  });

  it("unknown or malformed business ids are NOT_FOUND", async () => {
    const ownerA = await user(2, "owner.grill@example.test");
    for (const id of [randomUUID(), "not-a-uuid", "' or 1=1 --"]) {
      await expect(requireTenantAccess(platform, ownerA, id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  });

  it("an archived business closes to staff", async () => {
    const ownerB = await user(3, "owner.pizza@example.test");
    await owner.query("update platform.tenants set status = 'archived' where id = $1", [B]);
    try {
      await expect(requireTenantAccess(platform, ownerB, B)).rejects.toMatchObject({ code: "NOT_FOUND" });
    } finally {
      await owner.query("update platform.tenants set status = 'active' where id = $1", [B]);
    }
  });

  it("permissions follow the role", async () => {
    const kitchen = await requireTenantAccess(platform, await user(7, "kitchen.grill@example.test"), A);
    expect(() => requirePermission(kitchen, "menu.read")).not.toThrow();
    expect(() => requirePermission(kitchen, "menu.manage")).toThrow(expect.objectContaining({ code: "FORBIDDEN" }));
  });
});

describe("listMenuItems", () => {
  it("returns only the business's own items", async () => {
    const ctxA = await requireTenantAccess(platform, await user(2, "owner.grill@example.test"), A);
    const ctxB = await requireTenantAccess(platform, await user(3, "owner.pizza@example.test"), B);
    expect((await listMenuItems(router, ctxA)).map((i) => i.name)).toEqual(["Grill Burger", "Chicken Wrap", "Wrap Platter"]);
    expect((await listMenuItems(router, ctxB)).map((i) => i.name)).toEqual(["Margherita"]);
  });

  it("refuses a business on an unknown deployment instead of guessing", async () => {
    const ctxA = await requireTenantAccess(platform, await user(2, "owner.grill@example.test"), A);
    await expect(listMenuItems(router, { ...ctxA, deploymentId: randomUUID() })).rejects.toMatchObject({ code: "DEPLOYMENT_UNAVAILABLE" });
  });
});

describe("getBusinessSettings", () => {
  it("returns each business's own currency and time zone", async () => {
    const ctxA = await requireTenantAccess(platform, await user(2, "owner.grill@example.test"), A);
    const ctxB = await requireTenantAccess(platform, await user(3, "owner.pizza@example.test"), B);
    expect(await getBusinessSettings(router, ctxA)).toMatchObject({ currency: "PKR", timezone: "Asia/Karachi" });
    expect(await getBusinessSettings(router, ctxB)).toMatchObject({ currency: "USD", timezone: "America/New_York" });
  });
});

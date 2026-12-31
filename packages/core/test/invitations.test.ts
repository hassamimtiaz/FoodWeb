// Owner invitations (spec 8.1, 7.5; M2 slice 3) as the platform runtime role. Businesses and
// accounts made here belong to the test platform owner or use @example.test, so the fixture
// cleanup removes them after the run.
import { createHash, randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import {
  acceptInvite, createBusiness, createDeploymentRouter, createOwnerInvite, getTenantForPlatform, listMemberships,
  previewInvite, requireTenantAccess, resolvePrincipal, revokeInvite,
  type EmailMessage, type InviteAccount, type InviteDeps, type Mailer, type OnboardingDeps,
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

/** Records messages instead of sending them. */
function fakeMailer() {
  const sent: EmailMessage[] = [];
  const mailer: Mailer = { send: async (m) => (sent.push(m), { sent: true }) };
  return { sent, mailer };
}
const deps = (mailer: Mailer | null): InviteDeps => ({ platform, mailer, adminUrl: "http://admin.localhost:3000", productName: "Test Product" });

const operator = () =>
  resolvePrincipal(platform, { issuer: ISSUER, subject: "00000000-0000-4000-b000-000000000001", email: "platform@example.test" });
const ownerOfGrill = () =>
  resolvePrincipal(platform, { issuer: ISSUER, subject: "00000000-0000-4000-b000-000000000002", email: "owner.grill@example.test" });

/** A fresh business that finished setup, and a unique owner email for it. */
async function business(name = "Invite Test") {
  const email = `owner.${randomUUID().slice(0, 8)}@example.test`;
  const { tenantId } = await createBusiness(onboarding, await operator(), {
    name, slug: `i${randomUUID().slice(0, 8)}`, ownerEmail: email, currency: "PKR", timezone: "Asia/Karachi",
  }, randomUUID());
  return { tenantId, email };
}
/** An Auth account (no local Auth user behind it; the cleanup removes its identity). */
const account = (email: string, emailVerified = true): InviteAccount => ({ issuer: ISSUER, subject: randomUUID(), email, emailVerified });
const tokenOf = (link: string) => link.split("/invite/")[1]!;
const audit = async (tenantId: string) =>
  (await owner.query("select action, result from platform.platform_audit_logs where tenant_id = $1 and action like 'tenant.invite.%' order by id", [tenantId])).rows;

describe("createOwnerInvite", () => {
  it("emails a one-time link and stores only the token's hash", async () => {
    const { tenantId, email } = await business("Grill & <Co>");
    const { sent, mailer } = fakeMailer();
    const invite = await createOwnerInvite(deps(mailer), await operator(), tenantId, ` ${email.toUpperCase()} `);

    expect(invite).toMatchObject({ email, delivery: { sent: true } });
    expect(invite.link).toMatch(/^http:\/\/admin\.localhost:3000\/invite\/[A-Za-z0-9_-]{43}$/);
    const days = (invite.expiresAt.getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.9);
    expect(days).toBeLessThanOrEqual(7);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: email, idempotencyKey: `invite-${invite.invitationId}` });
    expect(sent[0]!.text).toContain(invite.link);
    expect(sent[0]!.html).toContain("Grill &amp; &lt;Co&gt;");
    expect(sent[0]!.html).not.toContain("<Co>");

    const token = tokenOf(invite.link);
    const { rows: [row] } = await owner.query("select * from platform.invitations where id = $1", [invite.invitationId]);
    expect(row).toMatchObject({
      tenant_id: tenantId, intended_email: email, target_role: "owner", redeemed_at: null, revoked_at: null,
      token_hash: createHash("sha256").update(token).digest("hex"),
    });
    expect(row.email_sent_at).toBeInstanceOf(Date);
    expect(JSON.stringify(row)).not.toContain(token);

    const detail = await getTenantForPlatform(platform, await operator(), tenantId);
    expect(detail).toMatchObject({ ownerEmail: null, pendingOwnerEmail: email, inviteState: "pending" });
    expect(detail.invite).toMatchObject({ id: invite.invitationId, email, state: "pending", emailError: null });
    expect(JSON.stringify(detail)).not.toContain(token);
    expect(await audit(tenantId)).toEqual([{ action: "tenant.invite.create", result: "success" }]);
  });

  it("still creates the invite when email isn't set up, and records why it wasn't sent", async () => {
    const { tenantId, email } = await business();
    const invite = await createOwnerInvite(deps(null), await operator(), tenantId, email);
    expect(invite.delivery).toEqual({ sent: false, reason: "Email isn't set up on this server." });
    expect((await getTenantForPlatform(platform, await operator(), tenantId)).invite).toMatchObject({
      state: "pending", emailSentAt: null, emailError: "Email isn't set up on this server.",
    });
    expect(await previewInvite(platform, tokenOf(invite.link))).toMatchObject({ tenantId, email });
  });

  it("records a failed send without failing the invite", async () => {
    const { tenantId, email } = await business();
    const failing: Mailer = { send: async () => { throw new Error("provider down: secret-key-123"); } };
    const invite = await createOwnerInvite(deps(failing), await operator(), tenantId, email);
    expect(invite.delivery).toEqual({ sent: false, reason: "Couldn't send the email." });
    const detail = await getTenantForPlatform(platform, await operator(), tenantId);
    expect(detail.invite?.emailError).toBe("Couldn't send the email.");
  });

  it("replaces the open invite: only the newest link works", async () => {
    const { tenantId, email } = await business();
    const op = await operator();
    const first = await createOwnerInvite(deps(null), op, tenantId, email);
    const second = await createOwnerInvite(deps(null), op, tenantId, "other.person@example.test");

    expect(await previewInvite(platform, tokenOf(first.link))).toBeNull();
    await expect(acceptInvite(platform, account(email), tokenOf(first.link))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await previewInvite(platform, tokenOf(second.link))).toMatchObject({ email: "other.person@example.test" });
    const { rows } = await owner.query(
      "select count(*)::int as n from platform.invitations where tenant_id = $1 and revoked_at is null and redeemed_at is null", [tenantId]);
    expect(rows[0].n).toBe(1);
  });

  it("refuses non-owners, bad input, unfinished businesses and businesses that have an owner", async () => {
    const op = await operator();
    const { tenantId, email } = await business();
    await expect(createOwnerInvite(deps(null), await ownerOfGrill(), tenantId, email)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(createOwnerInvite(deps(null), op, tenantId, "not-an-email")).rejects.toMatchObject({
      code: "VALIDATION_FAILED", fields: { email: "Enter a valid email address." },
    });
    await expect(createOwnerInvite(deps(null), op, randomUUID(), email)).rejects.toMatchObject({ code: "NOT_FOUND" });

    const failed = await createBusiness({ ...onboarding, router: createDeploymentRouter({}) }, op, {
      name: "Broken", slug: `i${randomUUID().slice(0, 8)}`, ownerEmail: email, currency: "PKR", timezone: "Asia/Karachi",
    }, randomUUID());
    await expect(createOwnerInvite(deps(null), op, failed.tenantId, email)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    const grill = "00000000-0000-4000-a000-00000000000a";
    await expect(createOwnerInvite(deps(null), op, grill, email)).rejects.toMatchObject({
      code: "VALIDATION_FAILED", message: "This business already has an owner.",
    });
  });
});

describe("acceptInvite", () => {
  it("makes the invited, verified account the owner, once", async () => {
    const { tenantId, email } = await business();
    const invite = await createOwnerInvite(deps(null), await operator(), tenantId, email);
    const token = tokenOf(invite.link);
    const me = account(email.toUpperCase());

    expect(await acceptInvite(platform, me, token)).toEqual({ tenantId });
    // Accepting again with the same account is harmless.
    expect(await acceptInvite(platform, me, token)).toEqual({ tenantId });

    const principal = await resolvePrincipal(platform, me);
    expect((await listMemberships(platform, principal)).map((m) => m.tenantId)).toEqual([tenantId]);
    await expect(requireTenantAccess(platform, principal, tenantId)).resolves.toMatchObject({ role: "owner", allowedBranchIds: "all" });

    const { rows: [row] } = await owner.query("select redeemed_at, redeemed_by from platform.invitations where id = $1", [invite.invitationId]);
    expect(row.redeemed_by).toBe(principal.identityId);
    expect(row.redeemed_at).toBeInstanceOf(Date);

    const detail = await getTenantForPlatform(platform, await operator(), tenantId);
    expect(detail).toMatchObject({ ownerEmail: email, pendingOwnerEmail: null, inviteState: null });
    expect(await previewInvite(platform, token)).toMatchObject({ redeemedBy: principal.identityId });
    await expect(createOwnerInvite(deps(null), await operator(), tenantId, email)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(await audit(tenantId)).toEqual([
      { action: "tenant.invite.create", result: "success" },
      { action: "tenant.invite.accept", result: "success" },
    ]);
  });

  it("refuses a different email (and audits it) or an unverified one, leaving the invite open", async () => {
    const { tenantId, email } = await business();
    const token = tokenOf((await createOwnerInvite(deps(null), await operator(), tenantId, email)).link);

    await expect(acceptInvite(platform, account("someone.else@example.test"), token)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(acceptInvite(platform, account(email, false), token)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    await expect(acceptInvite(platform, { ...account(email), email: null }, token)).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

    expect(await previewInvite(platform, token)).toMatchObject({ redeemedBy: null });
    const { rows } = await owner.query(
      "select count(*)::int as n from platform.tenant_memberships where tenant_id = $1", [tenantId]);
    expect(rows[0].n).toBe(0);
    expect(await audit(tenantId)).toEqual([
      { action: "tenant.invite.create", result: "success" },
      { action: "tenant.invite.accept", result: "denied" },
    ]);
  });

  it("refuses expired, revoked, used, unknown and malformed links", async () => {
    const op = await operator();
    const { tenantId, email } = await business();

    const expired = await createOwnerInvite(deps(null), op, tenantId, email);
    await owner.query("update platform.invitations set expires_at = now() - interval '1 minute' where id = $1", [expired.invitationId]);
    expect(await previewInvite(platform, tokenOf(expired.link))).toBeNull();
    await expect(acceptInvite(platform, account(email), tokenOf(expired.link))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await getTenantForPlatform(platform, op, tenantId)).inviteState).toBe("expired");

    const revoked = await createOwnerInvite(deps(null), op, tenantId, email);
    await revokeInvite(platform, op, revoked.invitationId);
    await expect(revokeInvite(platform, op, revoked.invitationId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await previewInvite(platform, tokenOf(revoked.link))).toBeNull();
    await expect(acceptInvite(platform, account(email), tokenOf(revoked.link))).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect((await getTenantForPlatform(platform, op, tenantId)).inviteState).toBe("revoked");

    const used = await createOwnerInvite(deps(null), op, tenantId, email);
    await acceptInvite(platform, account(email), tokenOf(used.link));
    // Someone else with the same address (another account) can't reuse it.
    await expect(acceptInvite(platform, account(email), tokenOf(used.link))).rejects.toMatchObject({ code: "NOT_FOUND" });

    for (const token of ["x".repeat(43), "short", "../../etc/passwd", ""]) {
      expect(await previewInvite(platform, token)).toBeNull();
      await expect(acceptInvite(platform, account(email), token)).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
    expect(await audit(tenantId)).toEqual([
      { action: "tenant.invite.create", result: "success" },
      { action: "tenant.invite.create", result: "success" },
      { action: "tenant.invite.revoke", result: "success" },
      { action: "tenant.invite.create", result: "success" },
      { action: "tenant.invite.accept", result: "success" },
    ]);
  });

  it("lets only one of two accounts accepting at the same time win", async () => {
    const { tenantId, email } = await business();
    const token = tokenOf((await createOwnerInvite(deps(null), await operator(), tenantId, email)).link);
    const results = await Promise.allSettled([acceptInvite(platform, account(email), token), acceptInvite(platform, account(email), token)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({ reason: { code: "NOT_FOUND" } });
    const { rows } = await owner.query("select count(*)::int as n from platform.tenant_memberships where tenant_id = $1", [tenantId]);
    expect(rows[0].n).toBe(1);
  });

  it("refuses non-owners revoking", async () => {
    const { tenantId, email } = await business();
    const invite = await createOwnerInvite(deps(null), await operator(), tenantId, email);
    await expect(revokeInvite(platform, await ownerOfGrill(), invite.invitationId)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(revokeInvite(platform, await operator(), "nope")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("database rules", () => {
  it("doesn't let the platform runtime change who an invitation is for, its role, token or expiry", async () => {
    const { tenantId, email } = await business();
    const { invitationId } = await createOwnerInvite(deps(null), await operator(), tenantId, email);
    for (const column of ["intended_email = 'x@example.test'", "target_role = 'admin'", "token_hash = repeat('0', 64)", "expires_at = now() + interval '1 year'"]) {
      await expect(platform.query(`update platform.invitations set ${column} where id = $1`, [invitationId]))
        .rejects.toMatchObject({ code: "42501" });
    }
    await expect(platform.query("delete from platform.invitations where id = $1", [invitationId])).rejects.toMatchObject({ code: "42501" });
  });

  it("allows only one open invitation per business, role and email", async () => {
    const { tenantId, email } = await business();
    await createOwnerInvite(deps(null), await operator(), tenantId, email);
    await expect(owner.query(
      `insert into platform.invitations (tenant_id, intended_email, target_role, token_hash, expires_at)
       values ($1, $2, 'owner', $3, now() + interval '1 day')`,
      [tenantId, email, "a".repeat(64)],
    )).rejects.toMatchObject({ code: "23505" });
  });
});

import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { z } from "zod";
import { AppError } from "../errors";
import { resolvePrincipal, type Principal, type VerifiedClaims } from "../identity/identity";
import { escapeHtml, type Mailer, type SendResult } from "../notifications/mailer";
import { requirePlatformOwner } from "./access";
import { recordPlatformAudit } from "./audit";

/*
 * Owner invitations (spec 8.1, 7.5): a random one-time token, stored only as its SHA-256
 * hash, tied to the intended email and role, with an expiry. It is redeemed only by a signed
 * in account whose verified email matches; the email in the request is never trusted.
 *
 * Delivery: the email is sent right after the invitation is saved and the result recorded
 * on it. The spec's outbox and worker replace this later (see ADR-020).
 */

export const INVITE_TTL_DAYS = 7;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 32 random bytes, base64url: 43 characters. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** Businesses an owner can be invited to. */
const INVITABLE: readonly string[] = ["onboarding", "active"];

export const hashInviteToken = (token: string) => createHash("sha256").update(token).digest("hex");

const emailSchema = z.string().trim().toLowerCase().max(320).pipe(z.email("Enter a valid email address."));

export type InviteDeps = {
  platform: pg.Pool;
  /** Null when email isn't configured here: the invitation is created and the link shown. */
  mailer: Mailer | null;
  /** Canonical restaurant admin URL, e.g. https://admin.example.com (spec 7.3: allowlisted host). */
  adminUrl: string;
  productName: string;
};

export type CreatedInvite = {
  invitationId: string;
  email: string;
  expiresAt: Date;
  /** The one-time link. Returned once, to the operator who made it; never stored. */
  link: string;
  delivery: SendResult;
};

export const inviteLink = (adminUrl: string, token: string) => `${adminUrl.replace(/\/+$/, "")}/invite/${token}`;

/**
 * Invites the owner of a business (platform owners only). Revokes any open owner invitation
 * for the business first, so only the newest link works. Then emails the link.
 */
export async function createOwnerInvite(
  deps: InviteDeps,
  operator: Principal,
  tenantId: string,
  rawEmail: string,
): Promise<CreatedInvite> {
  requirePlatformOwner(operator);
  if (!UUID.test(tenantId)) throw new AppError("NOT_FOUND", "Business not found.");
  const parsed = emailSchema.safeParse(rawEmail);
  if (!parsed.success) {
    throw new AppError("VALIDATION_FAILED", "Check the email address.", { email: "Enter a valid email address." });
  }
  const email = parsed.data;
  const token = randomBytes(32).toString("base64url");

  const client = await deps.platform.connect();
  let invite: { id: string; expires_at: Date };
  let tenantName: string;
  try {
    await client.query("begin");
    // Locks the business so two operators can't create invitations for it at the same time.
    const tenant = await client.query<{ name: string; status: string }>(
      "select name, status from platform.tenants where id = $1 for update", [tenantId]);
    if (!tenant.rows[0]) throw new AppError("NOT_FOUND", "Business not found.");
    if (!INVITABLE.includes(tenant.rows[0].status)) {
      throw new AppError("VALIDATION_FAILED", "Finish the business setup before inviting its owner.");
    }
    tenantName = tenant.rows[0].name;

    const owners = await client.query(
      "select 1 from platform.tenant_memberships where tenant_id = $1 and role = 'owner' and status = 'active' limit 1",
      [tenantId]);
    if (owners.rowCount) throw new AppError("VALIDATION_FAILED", "This business already has an owner.");

    const revoked = await client.query(
      `update platform.invitations set revoked_at = now()
        where tenant_id = $1 and target_role = 'owner' and redeemed_at is null and revoked_at is null`,
      [tenantId]);
    const inserted = await client.query<{ id: string; expires_at: Date }>(
      `insert into platform.invitations (tenant_id, intended_email, target_role, token_hash, expires_at, invited_by)
       values ($1, $2, 'owner', $3, now() + make_interval(days => $4), $5)
       returning id, expires_at`,
      [tenantId, email, hashInviteToken(token), INVITE_TTL_DAYS, operator.identityId]);
    invite = inserted.rows[0]!;
    await recordPlatformAudit(client, {
      actorId: operator.identityId, tenantId, action: "tenant.invite.create", target: `invitation:${invite.id}`,
      result: "success", metadata: { role: "owner", revokedPrevious: revoked.rowCount ?? 0 },
    });
    await client.query("commit");
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }

  const link = inviteLink(deps.adminUrl, token);
  const delivery = await deliver(deps, { to: email, tenantName, link, expiresAt: invite.expires_at, invitationId: invite.id });
  await deps.platform.query(
    delivery.sent
      ? "update platform.invitations set email_sent_at = now(), email_error_redacted = null where id = $1"
      : "update platform.invitations set email_error_redacted = $2 where id = $1",
    delivery.sent ? [invite.id] : [invite.id, delivery.reason.slice(0, 300)],
  );
  return { invitationId: invite.id, email, expiresAt: invite.expires_at, link, delivery };
}

async function deliver(
  deps: InviteDeps,
  m: { to: string; tenantName: string; link: string; expiresAt: Date; invitationId: string },
): Promise<SendResult> {
  if (!deps.mailer) return { sent: false, reason: "Email isn't set up on this server." };
  try {
    return await deps.mailer.send({ to: m.to, idempotencyKey: `invite-${m.invitationId}`, ...ownerInviteEmail({ ...m, productName: deps.productName }) });
  } catch {
    return { sent: false, reason: "Couldn't send the email." };
  }
}

/** The invitation email. Plain wording, no tracking, one link. */
export function ownerInviteEmail(m: { productName: string; tenantName: string; link: string; expiresAt: Date }) {
  const expires = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" }).format(m.expiresAt);
  const subject = `You're invited to manage ${m.tenantName} on ${m.productName}`;
  const text = [
    `You've been invited to manage ${m.tenantName} on ${m.productName} as its owner.`,
    "",
    `Accept the invitation: ${m.link}`,
    "",
    `The link works once and expires on ${expires}. Create your account with this email address, or sign in if you already have one.`,
    "If you weren't expecting this, you can ignore this email.",
  ].join("\n");
  const [p, t, l] = [escapeHtml(m.productName), escapeHtml(m.tenantName), escapeHtml(m.link)];
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f7f6;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18201d">
<table role="presentation" width="100%" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e3e7e5;border-radius:12px"><tr><td style="padding:32px">
<p style="margin:0 0 4px;font-size:13px;color:#5b6662">${p}</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">You're invited to manage ${t}</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.6">You've been invited to manage <strong>${t}</strong> on ${p} as its owner.</p>
<p style="margin:0 0 24px"><a href="${l}" style="display:inline-block;background:#0f766e;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">Accept invitation</a></p>
<p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#5b6662">The link works once and expires on ${escapeHtml(expires)}. Create your account with this email address, or sign in if you already have one.</p>
<p style="margin:0;font-size:13px;line-height:1.6;color:#5b6662">If you weren't expecting this, you can ignore this email.</p>
</td></tr></table></body></html>`;
  return { subject, text, html };
}

/** Revokes an open invitation (platform owners only). */
export async function revokeInvite(platform: pg.Pool, operator: Principal, invitationId: string): Promise<void> {
  requirePlatformOwner(operator);
  if (!UUID.test(invitationId)) throw new AppError("NOT_FOUND", "Invite not found.");
  const { rows } = await platform.query<{ tenant_id: string }>(
    `update platform.invitations set revoked_at = now()
      where id = $1 and redeemed_at is null and revoked_at is null returning tenant_id`,
    [invitationId]);
  if (!rows[0]) throw new AppError("NOT_FOUND", "This invite is no longer open.");
  await recordPlatformAudit(platform, {
    actorId: operator.identityId, tenantId: rows[0].tenant_id, action: "tenant.invite.revoke",
    target: `invitation:${invitationId}`, result: "success",
  });
}

export type InvitePreview = {
  tenantId: string;
  tenantName: string;
  email: string;
  expiresAt: Date;
  /** Identity that already accepted it, if any. */
  redeemedBy: string | null;
};

/**
 * What the invite page shows for a link. Null for a malformed, unknown, revoked or expired
 * link, or a business that can't take an owner: the page doesn't say which.
 */
export async function previewInvite(platform: pg.Pool, token: string): Promise<InvitePreview | null> {
  if (!TOKEN.test(token)) return null;
  const { rows } = await platform.query<InvitePreview>(
    `select i.tenant_id as "tenantId", t.name as "tenantName", i.intended_email as email,
            i.expires_at as "expiresAt", i.redeemed_by as "redeemedBy"
       from platform.invitations i join platform.tenants t on t.id = i.tenant_id
      where i.token_hash = $1 and i.revoked_at is null
        and (i.redeemed_at is not null or i.expires_at > now())
        and t.status = any($2)`,
    [hashInviteToken(token), INVITABLE]);
  return rows[0] ?? null;
}

/** A signed-in account, with whether the Auth server says its email is confirmed. */
export type InviteAccount = VerifiedClaims & { emailVerified: boolean };

const INVALID = "This invite link isn't valid anymore. Ask for a new one.";

/**
 * Redeems an invitation for the signed-in account and makes it the business's owner.
 * One transaction: lock, re-check, add the membership, mark it used, audit. Accepting the
 * same invitation again with the same account just returns the business.
 */
export async function acceptInvite(platform: pg.Pool, account: InviteAccount, token: string): Promise<{ tenantId: string }> {
  if (!TOKEN.test(token)) throw new AppError("NOT_FOUND", INVALID);
  if (!account.email || !account.emailVerified) {
    throw new AppError("VALIDATION_FAILED", "Confirm your email address first, then open the invite link again.");
  }
  const principal = await resolvePrincipal(platform, account);
  const email = account.email.toLowerCase();

  const client = await platform.connect();
  let denied: { tenantId: string; invitationId: string } | undefined;
  try {
    await client.query("begin");
    const { rows } = await client.query<{
      id: string; tenant_id: string; intended_email: string; target_role: string; expired: boolean;
      redeemed_by: string | null; revoked: boolean; tenant_status: string;
    }>(
      `select i.id, i.tenant_id, i.intended_email, i.target_role, i.expires_at <= now() as expired,
              i.redeemed_by, i.revoked_at is not null as revoked, t.status as tenant_status
         from platform.invitations i join platform.tenants t on t.id = i.tenant_id
        where i.token_hash = $1
        for update of i`,
      [hashInviteToken(token)]);
    const inv = rows[0];
    if (!inv || inv.revoked) throw new AppError("NOT_FOUND", INVALID);
    if (inv.redeemed_by) {
      if (inv.redeemed_by === principal.identityId) {
        await client.query("commit");
        return { tenantId: inv.tenant_id };
      }
      throw new AppError("NOT_FOUND", INVALID);
    }
    if (inv.expired || !INVITABLE.includes(inv.tenant_status)) throw new AppError("NOT_FOUND", INVALID);
    if (inv.intended_email !== email) {
      denied = { tenantId: inv.tenant_id, invitationId: inv.id };
      throw new AppError("FORBIDDEN", "This invite is for a different email address. Sign in with the address it was sent to.");
    }

    const added = await client.query(
      `insert into platform.tenant_memberships (tenant_id, identity_id, role, scope, status)
       values ($1, $2, $3, 'all', 'active')
       on conflict (tenant_id, identity_id) do nothing`,
      [inv.tenant_id, principal.identityId, inv.target_role]);
    if (!added.rowCount) {
      const existing = await client.query<{ role: string; status: string }>(
        "select role, status from platform.tenant_memberships where tenant_id = $1 and identity_id = $2",
        [inv.tenant_id, principal.identityId]);
      const m = existing.rows[0];
      if (!m || m.role !== inv.target_role || m.status !== "active") {
        throw new AppError("VALIDATION_FAILED", "This account already has different access to this business. Contact support.");
      }
    }
    await client.query(
      "update platform.invitations set redeemed_at = now(), redeemed_by = $2 where id = $1",
      [inv.id, principal.identityId]);
    await recordPlatformAudit(client, {
      actorId: principal.identityId, tenantId: inv.tenant_id, action: "tenant.invite.accept",
      target: `invitation:${inv.id}`, result: "success", metadata: { role: inv.target_role },
    });
    await client.query("commit");
    return { tenantId: inv.tenant_id };
  } catch (e) {
    await client.query("rollback").catch(() => {});
    if (denied) {
      await recordPlatformAudit(platform, {
        actorId: principal.identityId, tenantId: denied.tenantId, action: "tenant.invite.accept",
        target: `invitation:${denied.invitationId}`, result: "denied", metadata: { reason: "email_mismatch" },
      }).catch(() => {});
    }
    throw e;
  } finally {
    client.release();
  }
}

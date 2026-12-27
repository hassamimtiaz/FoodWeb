import type pg from "pg";
import { AppError } from "../errors";
import type { TenantStatus } from "../identity/access";
import type { Principal } from "../identity/identity";
import { requirePlatformOwner } from "./access";
import { PROVISIONING_STEPS, type ProvisioningStep } from "./onboarding";

/** One business as the platform console lists it (DTO: only these fields leave the core). */
export type PlatformTenantSummary = {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  /** Active primary storefront host, if any. */
  primaryHost: string | null;
  /** Email of the first owner with a membership; null until the owner has accepted an invite. */
  ownerEmail: string | null;
  /** While there is no owner: the latest invitation's email, else the one given at onboarding. */
  pendingOwnerEmail: string | null;
  /** State of the latest owner invitation, while there is no owner. */
  inviteState: InviteState | null;
  activeMembers: number;
  createdAt: Date;
};

export type InviteState = "pending" | "expired" | "revoked" | "accepted";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SUMMARY_COLUMNS = `
  t.id, t.name, t.slug, t.status, t.created_at as "createdAt",
  d.hostname as "primaryHost",
  owner.email as "ownerEmail",
  case when owner.email is null then coalesce(inv.intended_email,
    (select j.input->>'ownerEmail' from platform.provisioning_jobs j
      where j.tenant_id = t.id order by j.created_at desc limit 1))
  end as "pendingOwnerEmail",
  case when owner.email is null then inv.state end as "inviteState",
  (select count(*)::int from platform.tenant_memberships m
    where m.tenant_id = t.id and m.status = 'active') as "activeMembers"`;

const SUMMARY_FROM = `
  from platform.tenants t
  left join platform.tenant_domains d on d.tenant_id = t.id and d.is_primary and d.status = 'active'
  left join lateral (
    select i.email from platform.tenant_memberships m
      join platform.identities i on i.id = m.identity_id
     where m.tenant_id = t.id and m.role = 'owner' and m.status <> 'disabled'
     order by m.created_at, i.id limit 1
  ) owner on true
  left join lateral (
    select i.id, i.intended_email, i.expires_at, i.email_sent_at, i.email_error_redacted, i.created_at,
           case when i.redeemed_at is not null then 'accepted'
                when i.revoked_at is not null then 'revoked'
                when i.expires_at <= now() then 'expired'
                else 'pending' end as state
      from platform.invitations i
     where i.tenant_id = t.id and i.target_role = 'owner'
     order by i.created_at desc, i.id limit 1
  ) inv on true`;

/** Every business in the registry, newest first (spec 12.4 GET /tenants). */
export async function listTenantsForPlatform(platform: pg.Pool, principal: Principal): Promise<PlatformTenantSummary[]> {
  requirePlatformOwner(principal);
  const { rows } = await platform.query<PlatformTenantSummary>(
    `select ${SUMMARY_COLUMNS} ${SUMMARY_FROM} order by t.created_at desc, t.name, t.id`,
  );
  return rows;
}

export type ProvisioningJobView = {
  id: string;
  state: "pending" | "running" | "succeeded" | "failed";
  /** Step being run, or the one that failed. */
  step: ProvisioningStep | null;
  steps: { step: ProvisioningStep; completedAt: Date | null }[];
  attempt: number;
  error: string | null;
  createdAt: Date;
  finishedAt: Date | null;
  /** True when a failed or stalled job may be retried now. */
  retryable: boolean;
};

/** The latest owner invitation, for the business detail page. Never includes the token. */
export type OwnerInviteView = {
  id: string;
  email: string;
  state: InviteState;
  createdAt: Date;
  expiresAt: Date;
  emailSentAt: Date | null;
  emailError: string | null;
};

export type PlatformTenantDetail = PlatformTenantSummary & {
  deploymentName: string;
  /** Last operator status change (suspend, resume, archive), if any. */
  statusChange: { reason: string | null; at: Date; byEmail: string | null } | null;
  invite: OwnerInviteView | null;
  currency: string | null;
  timezone: string | null;
  job: ProvisioningJobView | null;
};

/** One business with its latest setup job (spec 12.4 GET /tenants/{id}, /provisioning-jobs/{id}). */
export async function getTenantForPlatform(platform: pg.Pool, principal: Principal, tenantId: string): Promise<PlatformTenantDetail> {
  requirePlatformOwner(principal);
  if (!UUID.test(tenantId)) throw new AppError("NOT_FOUND", "Business not found.");

  const { rows } = await platform.query<PlatformTenantSummary & {
    deploymentName: string; invite: OwnerInviteView | null;
    statusReason: string | null; statusChangedAt: Date | null; statusChangedBy: string | null;
  }>(
    `select ${SUMMARY_COLUMNS}, dep.name as "deploymentName",
            t.status_reason as "statusReason", t.status_changed_at as "statusChangedAt",
            (select email from platform.identities where id = t.status_changed_by) as "statusChangedBy",
            case when inv.id is null then null else json_build_object(
              'id', inv.id, 'email', inv.intended_email, 'state', inv.state, 'createdAt', inv.created_at,
              'expiresAt', inv.expires_at, 'emailSentAt', inv.email_sent_at, 'emailError', inv.email_error_redacted)
            end as invite
       ${SUMMARY_FROM}
       join platform.deployments dep on dep.id = t.deployment_id
      where t.id = $1`,
    [tenantId],
  );
  const tenant = rows[0];
  if (!tenant) throw new AppError("NOT_FOUND", "Business not found.");

  const jobs = await platform.query<{
    id: string; state: ProvisioningJobView["state"]; step: ProvisioningStep | null; completed_steps: Record<string, string>;
    attempt: number; last_error_redacted: string | null; created_at: Date; finished_at: Date | null;
    input: { currency?: string; timezone?: string }; stalled: boolean;
  }>(
    `select id, state, step, completed_steps, attempt, last_error_redacted, created_at, finished_at, input,
            (state = 'running' and updated_at < now() - interval '2 minutes') as stalled
       from platform.provisioning_jobs where tenant_id = $1 order by created_at desc limit 1`,
    [tenantId],
  );
  const j = jobs.rows[0];

  const invite = tenant.invite && {
    ...tenant.invite,
    createdAt: new Date(tenant.invite.createdAt),
    expiresAt: new Date(tenant.invite.expiresAt),
    emailSentAt: tenant.invite.emailSentAt ? new Date(tenant.invite.emailSentAt) : null,
  };

  const { statusReason, statusChangedAt, statusChangedBy, ...summary } = tenant;
  return {
    ...summary,
    statusChange: statusChangedAt ? { reason: statusReason, at: statusChangedAt, byEmail: statusChangedBy } : null,
    invite,
    currency: j?.input.currency ?? null,
    timezone: j?.input.timezone ?? null,
    job: j
      ? {
          id: j.id,
          state: j.state,
          step: j.step,
          steps: PROVISIONING_STEPS.map((step) => ({
            step,
            completedAt: j.completed_steps[step] ? new Date(j.completed_steps[step]) : null,
          })),
          attempt: j.attempt,
          error: j.last_error_redacted,
          createdAt: j.created_at,
          finishedAt: j.finished_at,
          retryable: j.state === "failed" || j.stalled,
        }
      : null,
  };
}

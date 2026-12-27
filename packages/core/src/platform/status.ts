import type pg from "pg";
import { z } from "zod";
import { AppError } from "../errors";
import type { TenantStatus } from "../identity/access";
import type { Principal } from "../identity/identity";
import { requirePlatformOwner } from "./access";
import { recordPlatformAudit } from "./audit";

/*
 * Operator-driven tenant status changes (spec 8.2 state machine, 12.4 suspend/resume/archive).
 * Every change goes through here: one row lock, an expected-status check, the change, audit.
 * Provisioning and publishing (onboarding -> active) have their own services.
 */

export type StatusAction = "suspend" | "resume" | "archive";

/** Allowed source statuses and the result, per action. */
export const STATUS_TRANSITIONS: Record<StatusAction, { from: readonly TenantStatus[]; to: TenantStatus }> = {
  suspend: { from: ["active"], to: "suspended" },
  resume: { from: ["suspended"], to: "active" },
  archive: { from: ["onboarding", "suspended"], to: "archived" },
};

/** Actions an operator may take on a business in this status. */
export const allowedStatusActions = (status: TenantStatus): StatusAction[] =>
  (Object.keys(STATUS_TRANSITIONS) as StatusAction[]).filter((a) => STATUS_TRANSITIONS[a].from.includes(status));

const PAST: Record<StatusAction, string> = { suspend: "suspended", resume: "resumed", archive: "archived" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const reasonSchema = z.string().trim().min(3, "Give a short reason (at least 3 characters).").max(500, "Keep the reason under 500 characters.");

export type StatusChangeInput = {
  /** The status the operator saw. A different current status means someone changed it first. */
  expectedStatus: TenantStatus;
  /** Required to suspend or archive; optional note when resuming. */
  reason?: string;
  /** Archive only: the business's address, typed to confirm. */
  confirmSlug?: string;
};

export async function changeTenantStatus(
  platform: pg.Pool,
  operator: Principal,
  tenantId: string,
  action: StatusAction,
  input: StatusChangeInput,
): Promise<{ status: TenantStatus }> {
  requirePlatformOwner(operator);
  const transition = STATUS_TRANSITIONS[action];
  if (!transition) throw new AppError("VALIDATION_FAILED", "Unknown action.");
  if (!UUID.test(tenantId)) throw new AppError("NOT_FOUND", "Business not found.");

  let reason: string | null = null;
  const rawReason = (input.reason ?? "").trim();
  if (action !== "resume" || rawReason) {
    const parsed = reasonSchema.safeParse(rawReason);
    if (!parsed.success) {
      throw new AppError("VALIDATION_FAILED", "Check the reason.", { reason: parsed.error.issues[0]!.message });
    }
    reason = parsed.data;
  }

  const client = await platform.connect();
  try {
    await client.query("begin");
    const { rows } = await client.query<{ slug: string; status: TenantStatus; deployment_status: string }>(
      `select t.slug, t.status, d.status as deployment_status
         from platform.tenants t join platform.deployments d on d.id = t.deployment_id
        where t.id = $1
        for update of t`,
      [tenantId]);
    const tenant = rows[0];
    if (!tenant) throw new AppError("NOT_FOUND", "Business not found.");
    if (tenant.status !== input.expectedStatus) {
      throw new AppError("VALIDATION_FAILED", "This business's status changed since you opened the page. Refresh and try again.");
    }
    if (!transition.from.includes(tenant.status)) {
      throw new AppError("VALIDATION_FAILED", `A business that is ${tenant.status} can't be ${PAST[action]}.`);
    }
    if (action === "archive" && (input.confirmSlug ?? "").trim().toLowerCase() !== tenant.slug) {
      throw new AppError("VALIDATION_FAILED", "Type the business address to confirm.", { confirmSlug: `Type ${tenant.slug} to confirm.` });
    }
    if (action === "resume" && tenant.deployment_status !== "ready") {
      throw new AppError("VALIDATION_FAILED", "This business's server isn't ready, so it can't be resumed yet.");
    }

    await client.query(
      `update platform.tenants
          set status = $2, status_reason = $3, status_changed_at = now(), status_changed_by = $4,
              routing_revision = routing_revision + 1, updated_at = now()
        where id = $1`,
      [tenantId, transition.to, reason, operator.identityId]);

    let revokedInvites = 0;
    if (action === "archive") {
      const revoked = await client.query(
        "update platform.invitations set revoked_at = now() where tenant_id = $1 and redeemed_at is null and revoked_at is null",
        [tenantId]);
      revokedInvites = revoked.rowCount ?? 0;
    }

    await recordPlatformAudit(client, {
      actorId: operator.identityId, tenantId, action: `tenant.${action}`, target: `tenant:${tenantId}`, result: "success",
      metadata: { from: tenant.status, to: transition.to, reason, ...(action === "archive" ? { revokedInvites } : {}) },
    });
    await client.query("commit");
    return { status: transition.to };
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

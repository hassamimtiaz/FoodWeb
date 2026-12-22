import type pg from "pg";
import { AppError } from "../errors";
import { resolvePrincipal, type Principal, type VerifiedClaims } from "../identity/identity";
import { requirePlatformOwner } from "./access";
import { recordPlatformAudit } from "./audit";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPEN: readonly string[] = ["onboarding", "active", "suspended"];

/**
 * Makes an Auth account the owner of a business, recording its identity first if needed.
 * Platform owners only. Idempotent: an existing membership is left as it is.
 * `via` says how the account was verified, for the audit log.
 */
export async function addOwnerMembership(
  platform: pg.Pool,
  operator: Principal,
  tenantId: string,
  account: VerifiedClaims,
  via: "dev_password" | "invitation",
): Promise<{ identityId: string; created: boolean }> {
  requirePlatformOwner(operator);
  if (!UUID.test(tenantId)) throw new AppError("NOT_FOUND", "Business not found.");
  const tenant = await platform.query<{ status: string }>("select status from platform.tenants where id = $1", [tenantId]);
  if (!tenant.rows[0]) throw new AppError("NOT_FOUND", "Business not found.");
  if (!OPEN.includes(tenant.rows[0].status)) {
    throw new AppError("VALIDATION_FAILED", "Finish the business setup before adding its owner.");
  }

  const owner = await resolvePrincipal(platform, account);
  const inserted = await platform.query(
    `insert into platform.tenant_memberships (tenant_id, identity_id, role, scope, status)
     values ($1, $2, 'owner', 'all', 'active')
     on conflict (tenant_id, identity_id) do nothing`,
    [tenantId, owner.identityId],
  );
  const created = inserted.rowCount === 1;
  if (created) {
    await recordPlatformAudit(platform, {
      actorId: operator.identityId, tenantId, action: "tenant.owner.add",
      target: `identity:${owner.identityId}`, result: "success", metadata: { via },
    });
  }
  return { identityId: owner.identityId, created };
}

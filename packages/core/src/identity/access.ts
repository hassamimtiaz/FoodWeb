import type pg from "pg";
import { AppError } from "../errors";
import { permissionsFor, type Permission, type TenantRole } from "./permissions";
import type { Principal } from "./identity";

export type TenantStatus =
  | "approved" | "provisioning" | "provisioning_failed" | "onboarding"
  | "active" | "suspended" | "migrating" | "archived";

/** Verified context for one request in one tenant (spec 5.3). Build only via requireTenantAccess. */
export type TenantContext = {
  tenantId: string;
  slug: string;
  name: string;
  tenantStatus: TenantStatus;
  deploymentId: string;
  routingRevision: number;
  actorId: string;
  role: TenantRole;
  permissions: ReadonlySet<Permission>;
  allowedBranchIds: readonly string[] | "all";
};

export type MembershipSummary = { tenantId: string; name: string; slug: string; role: TenantRole; tenantStatus: TenantStatus };

// Staff can work in these states; others (provisioning, migrating, archived) are closed.
const STAFF_OPEN: ReadonlySet<TenantStatus> = new Set(["onboarding", "active", "suspended"]);

/** The tenants this person can open, for the business picker (spec 12.3 GET /me/tenants). */
export async function listMemberships(platform: pg.Pool, principal: Principal): Promise<MembershipSummary[]> {
  const { rows } = await platform.query(
    `select t.id as "tenantId", t.name, t.slug, m.role, t.status as "tenantStatus"
     from platform.tenant_memberships m
     join platform.tenants t on t.id = m.tenant_id
     where m.identity_id = $1 and m.status = 'active' and t.status = any($2)
     order by t.name, t.id`,
    [principal.identityId, [...STAFF_OPEN]],
  );
  return rows;
}

/**
 * Checks that the person is an active member of the tenant and that the tenant is open to
 * staff. Anything else is NOT_FOUND, so other tenants' existence is never revealed.
 * The tenant id here is only a requested selection (spec 12.1); this is what authorizes it.
 */
export async function requireTenantAccess(platform: pg.Pool, principal: Principal, tenantId: string): Promise<TenantContext> {
  const notFound = new AppError("NOT_FOUND", "Business not found.");
  if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw notFound;

  const { rows } = await platform.query(
    `select t.id, t.slug, t.name, t.status, t.deployment_id, t.routing_revision, m.role, m.scope,
            coalesce(array_agg(g.branch_id) filter (where g.branch_id is not null), '{}') as branch_ids
     from platform.tenant_memberships m
     join platform.tenants t on t.id = m.tenant_id
     left join platform.membership_branch_grants g
       on g.tenant_id = m.tenant_id and g.identity_id = m.identity_id
     where m.tenant_id = $1 and m.identity_id = $2 and m.status = 'active'
     group by t.id, m.role, m.scope`,
    [tenantId, principal.identityId],
  );
  const row = rows[0];
  if (!row || !STAFF_OPEN.has(row.status)) throw notFound;

  return {
    tenantId: row.id,
    slug: row.slug,
    name: row.name,
    tenantStatus: row.status,
    deploymentId: row.deployment_id,
    routingRevision: Number(row.routing_revision),
    actorId: principal.identityId,
    role: row.role,
    permissions: permissionsFor(row.role),
    // An "assigned" membership with no grants sees no branches: fails closed.
    allowedBranchIds: row.scope === "all" ? "all" : row.branch_ids,
  };
}

export function requirePermission(ctx: TenantContext, permission: Permission): void {
  if (!ctx.permissions.has(permission)) {
    throw new AppError("FORBIDDEN", "You don't have permission to do that.");
  }
}

import type pg from "pg";
import type { Principal } from "../identity/identity";
import { requirePlatformOwner } from "./access";

export type PlatformAuditEntry = {
  actorId: string | null;
  tenantId: string | null;
  action: string;
  target?: string;
  result: "success" | "denied" | "failed";
  /** Redacted: no tokens, passwords, connection strings or customer personal data. */
  metadata?: Record<string, string | number | boolean | null>;
};

/** Appends one platform audit entry (spec 9.1 platform_audit_logs, 11.x). */
export async function recordPlatformAudit(db: pg.Pool | pg.PoolClient, entry: PlatformAuditEntry): Promise<void> {
  await db.query(
    `insert into platform.platform_audit_logs (actor_id, tenant_id, action, target, result, metadata_redacted)
     values ($1, $2, $3, $4, $5, $6)`,
    [entry.actorId, entry.tenantId, entry.action, entry.target ?? null, entry.result, JSON.stringify(entry.metadata ?? {})],
  );
}

/** One audit entry as the platform console shows it (DTO). */
export type PlatformAuditView = {
  id: string;
  occurredAt: Date;
  action: string;
  result: "success" | "denied" | "failed";
  target: string | null;
  actorEmail: string | null;
  tenantId: string | null;
  tenantName: string | null;
  metadata: Record<string, unknown>;
};

export type AuditFilter = {
  tenantId?: string;
  /** An action or a family: "tenant.invite" matches tenant.invite.create, .accept, ... */
  action?: string;
  /** Entries older than this id (the previous page's last id). */
  before?: string;
  /** 1-100, default 50. */
  limit?: number;
};

const ACTION = /^[a-z_]+(\.[a-z_]+)*$/;
const ID = /^\d{1,19}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Platform audit log, newest first, paged by id (spec 13.1, ADM-001). Platform owners only.
 * Invalid filters match nothing rather than everything.
 */
export async function listPlatformAudit(
  platform: pg.Pool,
  principal: Principal,
  filter: AuditFilter = {},
): Promise<{ entries: PlatformAuditView[]; nextBefore: string | null }> {
  requirePlatformOwner(principal);
  const limit = Math.min(Math.max(Math.trunc(filter.limit ?? 50), 1), 100);
  if ((filter.tenantId && !UUID_RE.test(filter.tenantId)) || (filter.action && !ACTION.test(filter.action))
      || (filter.before && !ID.test(filter.before))) {
    return { entries: [], nextBefore: null };
  }

  const { rows } = await platform.query<PlatformAuditView>(
    `select a.id::text as id, a.occurred_at as "occurredAt", a.action, a.result, a.target,
            i.email as "actorEmail", a.tenant_id as "tenantId", t.name as "tenantName",
            a.metadata_redacted as metadata
       from platform.platform_audit_logs a
       left join platform.identities i on i.id = a.actor_id
       left join platform.tenants t on t.id = a.tenant_id
      where ($1::uuid is null or a.tenant_id = $1)
        and ($2::text is null or a.action = $2 or left(a.action, length($2) + 1) = $2 || '.')
        and ($3::bigint is null or a.id < $3)
      order by a.id desc
      limit $4`,
    [filter.tenantId ?? null, filter.action ?? null, filter.before ?? null, limit + 1],
  );
  const entries = rows.slice(0, limit);
  return { entries, nextBefore: rows.length > limit ? entries[entries.length - 1]!.id : null };
}

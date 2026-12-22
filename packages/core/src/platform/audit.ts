import type pg from "pg";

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

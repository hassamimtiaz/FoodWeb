import type pg from "pg";

/** The tenant a transaction runs for. Only build this after membership/host checks pass. */
export type TenantScope = { tenantId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs `work` in one transaction with `app.tenant_id` set for that transaction only
 * (spec 10.5). RLS policies read it, so every query is limited to this tenant.
 */
export async function tenantTransaction<T>(
  pool: pg.Pool,
  scope: TenantScope,
  work: (db: pg.PoolClient) => Promise<T>,
): Promise<T> {
  if (!UUID.test(scope.tenantId)) throw new Error("tenantTransaction: invalid tenant id");

  const db = await pool.connect();
  let broken = false;
  try {
    await db.query("BEGIN");
    // Third argument `true` = transaction-local; it can't leak to the next pool user.
    await db.query("SELECT set_config('app.tenant_id', $1, true)", [scope.tenantId]);
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await db.query("ROLLBACK");
    } catch {
      broken = true; // Don't return a connection in an unknown state to the pool.
    }
    throw error;
  } finally {
    db.release(broken);
  }
}

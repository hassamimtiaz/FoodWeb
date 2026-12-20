import type pg from "pg";
import { AppError } from "../errors";
import type { TenantContext } from "../identity/access";

/**
 * Maps a tenant's deployment to the data-plane pool for it (spec 4.5 step 5).
 * MVP: one shared deployment. An unknown deployment is refused, never defaulted, so a
 * stale or wrong registry entry can't send writes to the wrong database.
 */
export function createDeploymentRouter(pools: Readonly<Record<string, pg.Pool>>) {
  return {
    poolFor(ctx: Pick<TenantContext, "deploymentId">): pg.Pool {
      const pool = pools[ctx.deploymentId];
      if (!pool) throw new AppError("DEPLOYMENT_UNAVAILABLE", "This business is temporarily unavailable.");
      return pool;
    },
  };
}

export type DeploymentRouter = ReturnType<typeof createDeploymentRouter>;

import "server-only";
import { createDeploymentRouter, type DeploymentRouter } from "@repo/core";
import { createPool, type DbPool } from "@repo/core/db";
import { serverEnv } from "./env";

// One pool per runtime role per process, reused across requests (and dev reloads).
const g = globalThis as unknown as { __pools?: { platform: DbPool; router: DeploymentRouter } };

export function pools() {
  if (!g.__pools) {
    const env = serverEnv();
    g.__pools = {
      platform: createPool({ connectionString: env.CONTROL_DATABASE_URL }),
      router: createDeploymentRouter({ [env.APP_DEPLOYMENT_ID]: createPool({ connectionString: env.APP_DATABASE_URL }) }),
    };
  }
  return g.__pools;
}

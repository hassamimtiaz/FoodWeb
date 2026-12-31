import "server-only";
import {
  createDeploymentRouter, createResendMailer, createS3Storage, type DeploymentRouter, type InviteDeps, type Mailer,
  type MediaDeps, type MediaStorage, type OnboardingDeps, type OutboxDeps,
} from "@repo/core";
import { createPool, type DbPool } from "@repo/core/db";
import { serverEnv } from "./env";

// One pool per runtime role per process, reused across requests (and dev reloads).
const g = globalThis as unknown as { __pools?: { platform: DbPool; router: DeploymentRouter }; __storage?: MediaStorage };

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

/** Where new businesses go: this app's shared deployment, under the platform base domain. */
export function onboardingDeps(): OnboardingDeps {
  const env = serverEnv();
  const { platform, router } = pools();
  return {
    platform, router, deploymentId: env.APP_DEPLOYMENT_ID, baseDomain: env.PLATFORM_BASE_DOMAIN,
    staffHosts: [env.ADMIN_HOST, env.PLATFORM_HOST],
  };
}

/** Resend when configured (never sends to reserved test domains); null shows links to copy instead. */
function mailer(): Mailer | null {
  const env = serverEnv();
  return env.RESEND_API_KEY && env.EMAIL_FROM ? createResendMailer({ apiKey: env.RESEND_API_KEY, from: env.EMAIL_FROM }) : null;
}

/** Owner invitations: links point at the canonical admin URL. */
export function inviteDeps(): InviteDeps {
  const env = serverEnv();
  return { platform: pools().platform, mailer: mailer(), adminUrl: env.ADMIN_URL, productName: env.PRODUCT_NAME };
}

/** Uploads and view links for business media: this deployment's private bucket (ADR-021). */
export function mediaDeps(): MediaDeps {
  if (!g.__storage) {
    const env = serverEnv();
    g.__storage = createS3Storage({
      endpoint: env.STORAGE_S3_ENDPOINT, region: env.STORAGE_S3_REGION, bucket: env.STORAGE_BUCKET,
      accessKeyId: env.STORAGE_S3_ACCESS_KEY_ID, secretAccessKey: env.STORAGE_S3_SECRET_ACCESS_KEY,
    });
  }
  return { router: pools().router, storage: g.__storage };
}

/** Order notifications (ADR-022): this deployment's businesses, sent through Resend when set up. */
export function outboxDeps(): OutboxDeps {
  const env = serverEnv();
  const { platform, router } = pools();
  return { platform, router, deploymentId: env.APP_DEPLOYMENT_ID, mailer: mailer(), adminUrl: env.ADMIN_URL };
}

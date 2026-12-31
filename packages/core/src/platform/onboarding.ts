import type pg from "pg";
import { z } from "zod";
import { defaultTheme } from "../branding/theme";
import { SUPPORTED_CURRENCIES, isValidTimeZone } from "../business/settings";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError, isAppError } from "../errors";
import type { Principal } from "../identity/identity";
import { isReservedSlug, isValidSlug } from "../tenancy/host";
import { requirePlatformOwner } from "./access";
import { recordPlatformAudit } from "./audit";
import { addressTakenError, resolveAddress, type ResolvedAddress } from "./domains";

/*
 * Assisted onboarding (spec 8.1, 16.2; M2 ONB-002/003), operator-created path.
 *
 *   createBusiness   reserve name + address on a ready shared deployment, record a job
 *   runProvisioning  data plane -> storefront address -> health check -> "onboarding"
 *   retryProvisioning  resume a failed (or stalled) job from its first unfinished step
 *
 * Every step is idempotent and its completion is stored on the job, so a retry, a
 * double submit or a crash never creates a second business, branch or address.
 * MVP: the job runs inline in the request that starts it; a worker takes over later
 * (WORK-001). The owner invitation is the next slice; the owner's email is kept on the job.
 */

export const PROVISIONING_STEPS = ["data_plane", "domain", "health_check", "activate"] as const;
export type ProvisioningStep = (typeof PROVISIONING_STEPS)[number];

export type OnboardingDeps = {
  platform: pg.Pool;
  router: DeploymentRouter;
  /** The shared deployment new businesses are placed on (APP_DEPLOYMENT_ID). */
  deploymentId: string;
  /** Storefront subdomains are `{name}.{baseDomain}` (PLATFORM_BASE_DOMAIN). */
  baseDomain: string;
  /** ADMIN_HOST and PLATFORM_HOST, which can never be a storefront address. */
  staffHosts: readonly string[];
};

export const newBusinessSchema = z.object({
  name: z.string().trim().min(1, "Enter the business name.").max(100, "Keep the name under 100 characters."),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3, "Use at least 3 characters.")
    .max(40, "Use at most 40 characters.")
    .refine(isValidSlug, "Use lowercase letters, numbers and single hyphens, starting and ending with a letter or number.")
    .refine((s) => !isReservedSlug(s), "That address is reserved. Choose another."),
  // Storefront address (ADR-024): a subdomain named after `slug`, or a whole domain.
  addressType: z.enum(["subdomain", "custom"], "Choose a kind of address.").default("subdomain"),
  domain: z.string().max(260).optional(),
  ownerEmail: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  currency: z.enum(SUPPORTED_CURRENCIES, "Choose a currency from the list."),
  timezone: z.string().refine(isValidTimeZone, "Choose a time zone from the list."),
});
export type NewBusinessInput = z.input<typeof newBusinessSchema>;
type NewBusiness = z.output<typeof newBusinessSchema>;

const IDEMPOTENCY_KEY = /^[A-Za-z0-9-]{16,100}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// A job still "running" with no progress for this long is treated as stalled (crashed request).
const STALE_AFTER = "2 minutes";

export type ProvisioningOutcome = { tenantId: string; jobId: string; state: "succeeded" | "failed"; replayed: boolean };

function validationError(error: z.ZodError): AppError {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    fields[key] ??= issue.message;
  }
  return new AppError("VALIDATION_FAILED", "Check the highlighted fields.", fields);
}

const isUniqueViolation = (e: unknown, constraint: string) =>
  typeof e === "object" && e !== null && (e as { code?: string }).code === "23505" &&
  (e as { constraint?: string }).constraint === constraint;

/**
 * Creates a business and runs its setup. Safe to call again with the same
 * idempotency key: the second call returns the first call's business and job.
 */
export async function createBusiness(
  deps: OnboardingDeps,
  principal: Principal,
  input: NewBusinessInput,
  idempotencyKey: string,
): Promise<ProvisioningOutcome> {
  requirePlatformOwner(principal);
  const parsed = newBusinessSchema.safeParse(input);
  if (!parsed.success) throw validationError(parsed.error);
  if (!IDEMPOTENCY_KEY.test(idempotencyKey)) throw new AppError("VALIDATION_FAILED", "Reload the page and try again.");
  const address = resolveAddress(
    { kind: parsed.data.addressType, subdomain: parsed.data.slug, domain: parsed.data.domain }, deps, "slug",
  );

  const reserved = await reserve(deps, principal, parsed.data, address, idempotencyKey);
  if (reserved.replayed) return reserved;
  const state = await runProvisioning(deps, reserved.jobId, principal.identityId);
  return { ...reserved, state };
}

/** Step 1-2 of spec 16.2, in one control-plane transaction. */
async function reserve(
  deps: OnboardingDeps,
  principal: Principal,
  business: NewBusiness,
  address: ResolvedAddress,
  idempotencyKey: string,
): Promise<ProvisioningOutcome> {
  const replay = async (): Promise<ProvisioningOutcome | null> => {
    const { rows } = await deps.platform.query<{ id: string; tenant_id: string; state: string }>(
      "select id, tenant_id, state from platform.provisioning_jobs where idempotency_key = $1",
      [idempotencyKey],
    );
    const job = rows[0];
    if (!job) return null;
    return { tenantId: job.tenant_id, jobId: job.id, state: job.state === "succeeded" ? "succeeded" : "failed", replayed: true };
  };

  const earlier = await replay();
  if (earlier) return earlier;
  const taken = await addressTakenError(deps.platform, address.hostname, null, address.type === "custom" ? "domain" : "slug");
  if (taken) throw taken;

  const db = await deps.platform.connect();
  try {
    await db.query("BEGIN");
    // Shared pools have no capacity limit in the MVP. Dedicated placement will need a
    // serialized placement check here (spec 9.1).
    const deployment = await db.query(
      "select id from platform.deployments where id = $1 and kind = 'shared' and status = 'ready'",
      [deps.deploymentId],
    );
    if (deployment.rowCount === 0) {
      throw new AppError("DEPLOYMENT_UNAVAILABLE", "No ready shared deployment is registered. See docs/runbooks/register-deployment.md.");
    }

    const tenant = await db.query<{ id: string }>(
      `insert into platform.tenants (name, slug, deployment_id, status, created_by)
       values ($1, $2, $3, 'provisioning', $4) returning id`,
      [business.name, business.slug, deps.deploymentId, principal.identityId],
    );
    const tenantId = tenant.rows[0]!.id;

    const job = await db.query<{ id: string }>(
      `insert into platform.provisioning_jobs (tenant_id, action, idempotency_key, state, input, created_by)
       values ($1, 'provision', $2, 'running', $3, $4) returning id`,
      [tenantId, idempotencyKey, JSON.stringify({
        ownerEmail: business.ownerEmail, currency: business.currency, timezone: business.timezone,
        hostname: address.hostname, domainType: address.type,
      }), principal.identityId],
    );

    await recordPlatformAudit(db, {
      actorId: principal.identityId, tenantId, action: "tenant.create", target: `tenant:${tenantId}`,
      result: "success", metadata: { slug: business.slug, hostname: address.hostname },
    });
    await db.query("COMMIT");
    return { tenantId, jobId: job.rows[0]!.id, state: "failed", replayed: false };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => undefined);
    // The same request submitted twice at once: the other one won; return its result. Its
    // tenant row takes the address first, so the loser usually fails on the slug, not the key.
    if (isUniqueViolation(error, "tenants_slug_key") || isUniqueViolation(error, "provisioning_jobs_idempotency_key_key")) {
      const winner = await replay();
      if (winner) return winner;
    }
    if (isUniqueViolation(error, "tenants_slug_key")) {
      throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", {
        slug: address.type === "custom" ? "That short name is already taken." : "That address is already taken.",
      });
    }
    throw error;
  } finally {
    db.release();
  }
}

type JobRow = {
  id: string;
  tenant_id: string;
  slug: string;
  name: string;
  created_by: string;
  deployment_id: string;
  // hostname/domainType: absent on jobs created before ADR-024, which always used the subdomain.
  input: { currency: string; timezone: string; hostname?: string; domainType?: "platform_subdomain" | "custom" };
  completed_steps: Record<string, string>;
  attempt: number;
};

type StepContext = { deps: OnboardingDeps; job: JobRow };

const STEPS: Record<ProvisioningStep, (c: StepContext) => Promise<void>> = {
  // Spec 16.2 step 3: local tenant row, settings and default branch, in the tenant's own context.
  async data_plane({ deps, job }) {
    const pool = deps.router.poolFor({ deploymentId: job.deployment_id });
    await tenantTransaction(pool, { tenantId: job.tenant_id }, async (db) => {
      await db.query("insert into app.tenants (id) values ($1) on conflict (id) do nothing", [job.tenant_id]);
      await db.query(
        `insert into app.business_settings (tenant_id, currency, timezone) values ($1, $2, $3)
         on conflict (tenant_id) do nothing`,
        [job.tenant_id, job.input.currency, job.input.timezone],
      );
      await db.query(
        `insert into app.branches (tenant_id, name, slug) values ($1, 'Main', 'main')
         on conflict (tenant_id, slug) do nothing`,
        [job.tenant_id],
      );
      // Spec 8.1 "theme draft": a default draft named after the business, never published here.
      await db.query(
        `insert into app.branding (tenant_id, draft_json, updated_by) values ($1, $2, $3)
         on conflict (tenant_id) do nothing`,
        [job.tenant_id, JSON.stringify(defaultTheme(job.name)), job.created_by],
      );
    });
  },

  // Step 4: the storefront address chosen at creation (ADR-024): a platform subdomain or a
  // domain the platform owner connects by hand.
  async domain({ deps, job }) {
    const hostname = job.input.hostname ?? `${job.slug}.${deps.baseDomain}`;
    await deps.platform.query(
      `insert into platform.tenant_domains (tenant_id, hostname, type, status, tls_ready, is_primary, verified_at)
       values ($1, $2, $3, 'active', true, true, now())
       on conflict (hostname) do nothing`,
      [job.tenant_id, hostname, job.input.domainType ?? "platform_subdomain"],
    );
    const { rows } = await deps.platform.query<{ tenant_id: string }>(
      "select tenant_id from platform.tenant_domains where hostname = $1",
      [hostname],
    );
    if (rows[0]?.tenant_id !== job.tenant_id) {
      throw new AppError("VALIDATION_FAILED", `The address ${hostname} belongs to another business.`);
    }
  },

  // Step 6: what the data plane holds for this tenant, read back through the runtime role.
  async health_check({ deps, job }) {
    const pool = deps.router.poolFor({ deploymentId: job.deployment_id });
    const ok = await tenantTransaction(pool, { tenantId: job.tenant_id }, async (db) => {
      const { rows } = await db.query<{ tenant: number; settings: number; branches: number; branding: number }>(
        `select (select count(*)::int from app.tenants where id = $1) as tenant,
                (select count(*)::int from app.business_settings where tenant_id = $1) as settings,
                (select count(*)::int from app.branches where tenant_id = $1) as branches,
                (select count(*)::int from app.branding where tenant_id = $1) as branding`,
        [job.tenant_id],
      );
      const r = rows[0]!;
      return r.tenant === 1 && r.settings === 1 && r.branches >= 1 && r.branding === 1;
    });
    if (!ok) throw new AppError("TENANT_UNAVAILABLE", "The business's data isn't complete. Retry setup.");
  },

  // Step 7: staff can start setting up; the storefront stays unpublished.
  async activate({ deps, job }) {
    await deps.platform.query(
      `update platform.tenants set status = 'onboarding', updated_at = now()
       where id = $1 and status in ('provisioning', 'provisioning_failed')`,
      [job.tenant_id],
    );
  },
};

/** Error text safe for operators: our own messages, never driver or connection details. */
function redact(error: unknown, step: ProvisioningStep): string {
  if (isAppError(error)) return error.message;
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)
    ? `Database error ${code} during ${step}.`
    : `Unexpected error during ${step}.`;
}

/** Runs every unfinished step in order. Returns the final job state; never throws for a step failure. */
async function runProvisioning(deps: OnboardingDeps, jobId: string, actorId: string): Promise<"succeeded" | "failed"> {
  const { rows } = await deps.platform.query<JobRow>(
    `select j.id, j.tenant_id, t.slug, t.name, j.created_by, t.deployment_id, j.input, j.completed_steps, j.attempt
       from platform.provisioning_jobs j join platform.tenants t on t.id = j.tenant_id
      where j.id = $1`,
    [jobId],
  );
  const job = rows[0];
  if (!job) throw new AppError("NOT_FOUND", "Setup job not found.");

  for (const step of PROVISIONING_STEPS) {
    if (job.completed_steps[step]) continue;
    await deps.platform.query("update platform.provisioning_jobs set step = $2, updated_at = now() where id = $1", [jobId, step]);
    try {
      await STEPS[step]({ deps, job });
    } catch (error) {
      const message = redact(error, step);
      await deps.platform.query(
        `update platform.provisioning_jobs
            set state = 'failed', last_error_redacted = $2, updated_at = now(), finished_at = now()
          where id = $1`,
        [jobId, message],
      );
      await deps.platform.query(
        "update platform.tenants set status = 'provisioning_failed', updated_at = now() where id = $1 and status = 'provisioning'",
        [job.tenant_id],
      );
      await recordPlatformAudit(deps.platform, {
        actorId, tenantId: job.tenant_id, action: "tenant.provision", target: `job:${jobId}`,
        result: "failed", metadata: { step, attempt: job.attempt },
      });
      return "failed";
    }
    await deps.platform.query(
      `update platform.provisioning_jobs
          set completed_steps = completed_steps || jsonb_build_object($2::text, now()), updated_at = now()
        where id = $1`,
      [jobId, step],
    );
  }

  await deps.platform.query(
    `update platform.provisioning_jobs
        set state = 'succeeded', step = null, last_error_redacted = null, updated_at = now(), finished_at = now()
      where id = $1`,
    [jobId],
  );
  await recordPlatformAudit(deps.platform, {
    actorId, tenantId: job.tenant_id, action: "tenant.provision", target: `job:${jobId}`,
    result: "success", metadata: { attempt: job.attempt },
  });
  return "succeeded";
}

/**
 * Resumes a failed job, or one stalled mid-run, from its first unfinished step. Only one
 * caller can claim a job: the state change below is atomic.
 */
export async function retryProvisioning(deps: OnboardingDeps, principal: Principal, jobId: string): Promise<ProvisioningOutcome> {
  requirePlatformOwner(principal);
  if (!UUID.test(jobId)) throw new AppError("NOT_FOUND", "Setup job not found.");

  const claimed = await deps.platform.query<{ tenant_id: string; attempt: number }>(
    `update platform.provisioning_jobs
        set state = 'running', attempt = attempt + 1, last_error_redacted = null, finished_at = null, updated_at = now()
      where id = $1
        and (state = 'failed' or (state = 'running' and updated_at < now() - interval '${STALE_AFTER}'))
      returning tenant_id, attempt`,
    [jobId],
  );
  const job = claimed.rows[0];
  if (!job) {
    const exists = await deps.platform.query("select 1 from platform.provisioning_jobs where id = $1", [jobId]);
    if (exists.rowCount === 0) throw new AppError("NOT_FOUND", "Setup job not found.");
    throw new AppError("VALIDATION_FAILED", "This setup is already running or has finished.");
  }

  await deps.platform.query(
    "update platform.tenants set status = 'provisioning', updated_at = now() where id = $1 and status = 'provisioning_failed'",
    [job.tenant_id],
  );
  await recordPlatformAudit(deps.platform, {
    actorId: principal.identityId, tenantId: job.tenant_id, action: "tenant.provision.retry",
    target: `job:${jobId}`, result: "success", metadata: { attempt: job.attempt },
  });
  const state = await runProvisioning(deps, jobId, principal.identityId);
  return { tenantId: job.tenant_id, jobId, state, replayed: false };
}

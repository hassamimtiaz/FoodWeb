import "server-only";
import { z } from "zod";

// Server configuration (spec 18.3). Only the Supabase URL and publishable key are public.
// An empty value (KEY=) counts as unset.
const optional = <T extends z.ZodType>(t: T) => z.preprocess((v) => (v === "" ? undefined : v), t.optional());
const host = z.string().min(1).regex(/^[a-z0-9.-]+$/, "lowercase hostname without port");
const schema = z.object({
  APP_ENV: z.enum(["development", "staging", "production"]),
  PLATFORM_BASE_DOMAIN: host,
  ADMIN_HOST: host,
  PLATFORM_HOST: host,
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  AUTH_EXPECTED_ISSUER: z.url(),
  AUTH_EXPECTED_AUDIENCE: z.string().min(1),
  CONTROL_DATABASE_URL: z.string().startsWith("postgres"),
  APP_DATABASE_URL: z.string().startsWith("postgres"),
  APP_DEPLOYMENT_ID: z.guid(),
  // The product's own name in the admin UI. Never hardcode it: the name will change.
  PRODUCT_NAME: z.string().trim().min(1).max(40).default("Restaurant platform"),
  // Canonical restaurant admin URL used in invitation emails (spec 7.3). Its host must be ADMIN_HOST.
  ADMIN_URL: z.url(),
  // Transactional email (Resend). Optional in development: without it, invite links are shown
  // to copy instead of emailed. Required in staging and production.
  RESEND_API_KEY: optional(z.string().trim().min(1)),
  EMAIL_FROM: optional(z.string().trim().min(3).max(200)),
  // Media storage (ADR-021): the deployment's Supabase Storage through its S3 endpoint, with
  // S3 access keys (file storage only; never the service-role key). Server only.
  STORAGE_S3_ENDPOINT: z.url(),
  STORAGE_S3_REGION: z.string().trim().min(1),
  STORAGE_S3_ACCESS_KEY_ID: z.string().trim().min(1),
  STORAGE_S3_SECRET_ACCESS_KEY: z.string().trim().min(1),
  STORAGE_BUCKET: z.string().trim().regex(/^[a-z0-9-]{3,63}$/).default("media"),
  // Shared secret for the scheduled outbox run (POST /internal/outbox on the admin host,
  // ADR-022). Optional in development (the route is then off); required elsewhere.
  WORKER_SECRET: optional(z.string().trim().min(32, "at least 32 characters")),
});

let cached: z.infer<typeof schema> | undefined;

/** Validated on first use, so a missing variable fails loudly with its name, not its value. */
export function serverEnv() {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      // Name and rule only, never the value: values can be secrets.
      const names = parsed.error.issues.map((i) => `${i.path.join(".")} (${i.message})`).join(", ");
      throw new Error(`Invalid or missing environment variables: ${names}. See apps/web/.env.example.`);
    }
    const env = parsed.data;
    for (const name of ["CONTROL_DATABASE_URL", "APP_DATABASE_URL"] as const) {
      if (/\/\/(postgres|supabase_admin)[:@.]/.test(env[name])) {
        throw new Error(`${name} must use a restricted runtime login, not the owner role.`);
      }
    }
    const admin = new URL(env.ADMIN_URL);
    if (admin.hostname !== env.ADMIN_HOST || admin.pathname !== "/" || admin.search || admin.hash) {
      throw new Error("ADMIN_URL must be the origin of ADMIN_HOST, e.g. https://admin.example.com.");
    }
    if (env.APP_ENV !== "development") {
      if (admin.protocol !== "https:") throw new Error("ADMIN_URL must use https outside development.");
      if (new URL(env.STORAGE_S3_ENDPOINT).protocol !== "https:") throw new Error("STORAGE_S3_ENDPOINT must use https outside development.");
      if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
        throw new Error("RESEND_API_KEY and EMAIL_FROM are required outside development.");
      }
      if (!env.WORKER_SECRET) throw new Error("WORKER_SECRET is required outside development.");
    }
    if (!!env.RESEND_API_KEY !== !!env.EMAIL_FROM) {
      throw new Error("Set both RESEND_API_KEY and EMAIL_FROM, or neither.");
    }
    cached = env;
  }
  return cached;
}

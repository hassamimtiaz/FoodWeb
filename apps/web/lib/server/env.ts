import "server-only";
import { z } from "zod";

// Server configuration (spec 18.3). Only the Supabase URL and publishable key are public.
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
  // LOCAL DEVELOPMENT ONLY: new businesses get an owner login (password "password123")
  // straight away, instead of an invitation. Refused outside local development below.
  DEV_INSTANT_OWNER: z.enum(["true", "false"]).default("false"),
});

let cached: z.infer<typeof schema> | undefined;

/** Validated on first use, so a missing variable fails loudly with its name, not its value. */
export function serverEnv() {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const names = parsed.error.issues.map((i) => i.path.join(".")).join(", ");
      throw new Error(`Invalid or missing environment variables: ${names}. See apps/web/.env.example.`);
    }
    const env = parsed.data;
    for (const name of ["CONTROL_DATABASE_URL", "APP_DATABASE_URL"] as const) {
      if (/\/\/(postgres|supabase_admin)[:@.]/.test(env[name])) {
        throw new Error(`${name} must use a restricted runtime login, not the owner role.`);
      }
    }
    if (env.DEV_INSTANT_OWNER === "true") {
      const host = new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname;
      if (env.APP_ENV !== "development" || !["127.0.0.1", "localhost"].includes(host)) {
        throw new Error("DEV_INSTANT_OWNER is only allowed with APP_ENV=development and a local Supabase.");
      }
    }
    cached = env;
  }
  return cached;
}

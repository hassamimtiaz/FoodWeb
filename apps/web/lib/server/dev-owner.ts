import "server-only";
import { createClient } from "@supabase/supabase-js";
import { addOwnerMembership, getTenantForPlatform, type Principal } from "@repo/core";
import { pools } from "./db";
import { serverEnv } from "./env";

/*
 * LOCAL DEVELOPMENT ONLY (DEV_INSTANT_OWNER=true; env.ts refuses it elsewhere).
 * Stands in for the owner invitation until it exists (M2 slice 3): gives the business's
 * owner email a login with a known password and makes it the owner. It uses the public
 * Auth sign-up API with the publishable key, never the service-role key.
 */
export const DEV_OWNER_PASSWORD = "password123";

export const devInstantOwnerEnabled = () => serverEnv().DEV_INSTANT_OWNER === "true";

/** Auth user id for `email`: signs it up, or signs in if it already exists with the dev password. */
async function devAuthUserId(email: string): Promise<string> {
  const env = serverEnv();
  // A throwaway client: no cookies and no stored session, so the operator stays signed in as themselves.
  const auth = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;

  const signUp = await auth.signUp({ email, password: DEV_OWNER_PASSWORD });
  if (!signUp.error && signUp.data.user?.identities?.length) return signUp.data.user.id;

  const signIn = await auth.signInWithPassword({ email, password: DEV_OWNER_PASSWORD });
  if (signIn.error || !signIn.data.user) {
    throw new Error(`${email} already has a login with a different password. Use another owner email, or reset its password in Supabase Studio.`);
  }
  await auth.signOut({ scope: "local" });
  return signIn.data.user.id;
}

/** Gives the business's pending owner a login and owner membership. Idempotent. */
export async function createDevOwner(operator: Principal, tenantId: string): Promise<{ email: string }> {
  if (!devInstantOwnerEnabled()) throw new Error("DEV_INSTANT_OWNER is off.");
  const { platform } = pools();
  const tenant = await getTenantForPlatform(platform, operator, tenantId);
  const email = tenant.ownerEmail ?? tenant.pendingOwnerEmail;
  if (!email) throw new Error("This business has no owner email.");
  if (tenant.ownerEmail) return { email };

  const subject = await devAuthUserId(email);
  await addOwnerMembership(platform, operator, tenantId, { issuer: serverEnv().AUTH_EXPECTED_ISSUER, subject, email }, "dev_password");
  return { email };
}

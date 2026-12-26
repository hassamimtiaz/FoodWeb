import "server-only";
import { cache } from "react";
import { forbidden, notFound, redirect } from "next/navigation";
import {
  isAppError, listMemberships, requireTenantAccess, resolvePrincipal, type InviteAccount, type Principal,
} from "@repo/core";
import { pools } from "./db";
import { serverEnv } from "./env";
import { authClient } from "./supabase";

/**
 * The signed-in person, from a verified token (spec 6.1): getClaims checks the signature;
 * we also require the expected issuer, audience and an unexpired token.
 */
export const getPrincipal = cache(async (): Promise<Principal | null> => {
  const env = serverEnv();
  const supabase = await authClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims) return null;

  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  const valid =
    claims.iss === env.AUTH_EXPECTED_ISSUER &&
    audiences.includes(env.AUTH_EXPECTED_AUDIENCE) &&
    typeof claims.exp === "number" && claims.exp * 1000 > Date.now() &&
    typeof claims.sub === "string";
  if (!valid) return null;

  try {
    return await resolvePrincipal(pools().platform, {
      issuer: claims.iss,
      subject: claims.sub,
      email: typeof claims.email === "string" ? claims.email : null,
    });
  } catch (e) {
    if (isAppError(e) && e.code === "IDENTITY_DISABLED") return null;
    throw e;
  }
});

/**
 * The signed-in account for accepting an invitation. Asks the Auth server for the user, because
 * whether the email is confirmed (email_confirmed_at) isn't a trustworthy token claim. Null when
 * signed out, or when the token and the Auth user don't agree.
 */
export async function getInviteAccount(): Promise<InviteAccount | null> {
  const principal = await getPrincipal();
  if (!principal) return null;
  const supabase = await authClient();
  const { data: claims } = await supabase.auth.getClaims();
  const { data, error } = await supabase.auth.getUser();
  const user = data.user;
  if (error || !user || !claims?.claims || user.id !== claims.claims.sub || !user.email) return null;
  return {
    issuer: serverEnv().AUTH_EXPECTED_ISSUER,
    subject: user.id,
    email: user.email.toLowerCase(),
    emailVerified: !!user.email_confirmed_at,
  };
}

/** Use in every staff page and server action. Redirects to sign-in when signed out. */
export async function requirePrincipal(next = "/"): Promise<Principal> {
  const principal = await getPrincipal();
  if (!principal) redirect(`/login?next=${encodeURIComponent(next)}`);
  return principal;
}

/**
 * Platform console pages (spec 13.1). Signed-out visitors go to sign-in; anyone signed in
 * without platform owner access gets 403. Core platform services check again.
 */
export async function requirePlatformOwner(path = "/"): Promise<Principal> {
  const principal = await requirePrincipal(path);
  if (!principal.isPlatformOwner) forbidden();
  return principal;
}

export const myBusinesses = cache(async () => listMemberships(pools().platform, await requirePrincipal()));

/**
 * Tenant context for a staff request. The route's tenant id is only a requested selection.
 * `path` is the page being opened, so signing in returns the person to it.
 */
export const requireTenant = cache(async (tenantId: string, path: string = `/t/${tenantId}`) => {
  const principal = await requirePrincipal(path);
  try {
    return await requireTenantAccess(pools().platform, principal, tenantId);
  } catch (e) {
    return handleAppError(e);
  }
});

/** Turns core errors into the matching HTTP response (spec 12.1). */
export function handleAppError(e: unknown): never {
  if (isAppError(e)) {
    if (e.code === "NOT_FOUND") notFound();
    if (e.code === "FORBIDDEN") forbidden();
    if (e.code === "UNAUTHENTICATED") redirect("/login");
  }
  throw e;
}

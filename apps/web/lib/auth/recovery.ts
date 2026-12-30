import "server-only";
import { cookies, headers } from "next/headers";
import { serverEnv } from "@/lib/server/env";

/*
 * Password reset (forgot password). Supabase Auth emails a one-time link that returns to this
 * host's /auth/confirm; that route signs the person in and sets RECOVERY_COOKIE, which the
 * reset page requires. So an ordinary signed-in session can't change the password without
 * the old one: only a fresh link from the inbox can.
 */
export const RECOVERY_COOKIE = "pw_recovery";
/** How long after opening the link the new password must be set. */
export const RECOVERY_MINUTES = 15;

export type Portal = "admin" | "platform";

/** Which staff portal this request came in on (proxy.ts already routed it by Host). */
export async function currentPortal(): Promise<Portal> {
  const host = ((await headers()).get("host") ?? "").split(":")[0]!.toLowerCase();
  return host === serverEnv().PLATFORM_HOST ? "platform" : "admin";
}

/**
 * Where the email link returns. Built from configuration, never the request's Host header,
 * so a forged Host can't point reset links at another site. The platform console shares the
 * admin's scheme and port.
 */
export function confirmUrl(portal: Portal): string {
  const env = serverEnv();
  const url = new URL(env.ADMIN_URL);
  if (portal === "platform") url.hostname = env.PLATFORM_HOST;
  return `${url.origin}/auth/confirm`;
}

export async function setRecoveryCookie(userId: string) {
  (await cookies()).set(RECOVERY_COOKIE, userId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: RECOVERY_MINUTES * 60,
  });
}

/** The user id the reset link was opened for, if it's still in time. */
export async function recoveryUserId(): Promise<string | null> {
  return (await cookies()).get(RECOVERY_COOKIE)?.value ?? null;
}

export async function clearRecoveryCookie() {
  (await cookies()).delete(RECOVERY_COOKIE);
}

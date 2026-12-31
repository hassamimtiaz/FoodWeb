"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { isRateLimited, logAuthFailure, describeAuthFailure, weakPasswordMessage } from "@/lib/server/auth-errors";
import { allow } from "@/lib/server/rate-limit";
import { authClient } from "@/lib/server/supabase";
import { newPassword } from "./passwords";
import { clearRecoveryCookie, confirmUrl, currentPortal, recoveryUserId } from "./recovery";

// No redirect() in server actions (ADR-018): return the destination; the form navigates.

export type ForgotState = { sent?: boolean; error?: string; email?: string };
export type ResetState = {
  fieldErrors?: { password?: string; confirm?: string };
  error?: string;
  expired?: boolean;
  redirectTo?: string;
};

const FIFTEEN_MINUTES = 15 * 60_000;
// Per 15 minutes. Looser in development, where every request shares the visitor "local" and
// the dev server keeps its counts between test runs.
const DEV = process.env.NODE_ENV !== "production";
const PER_VISITOR = DEV ? 100 : 5;
const PER_ADDRESS = DEV ? 30 : 3;
const BUSY = "Too many tries. Wait a few minutes and try again.";

/**
 * Emails a reset link. The answer is the same whether or not an account exists, so the form
 * can't be used to find out who has one. Limited per visitor and per address, on top of
 * Supabase Auth's own limits.
 */
export async function requestPasswordReset(_prev: ForgotState, form: FormData): Promise<ForgotState> {
  const raw = form.get("email");
  const email = typeof raw === "string" ? raw.trim().slice(0, 320) : "";
  const parsed = z.email().safeParse(email);
  if (!parsed.success) return { error: "Enter a valid email address.", email };

  const visitor = ((await headers()).get("x-forwarded-for") ?? "").split(",")[0]!.trim() || "local";
  const address = parsed.data.toLowerCase();
  if (!allow(`reset:visitor:${visitor}`, PER_VISITOR, FIFTEEN_MINUTES) || !allow(`reset:email:${address}`, PER_ADDRESS, FIFTEEN_MINUTES)) {
    return { error: BUSY, email };
  }

  const supabase = await authClient();
  const { error } = await supabase.auth.resetPasswordForEmail(address, { redirectTo: confirmUrl(await currentPortal()) });
  if (error) {
    if (isRateLimited(error)) return { error: BUSY, email };
    // Same wording whatever the cause, so the answer never hints whether an account exists;
    // the reference leads to Auth's actual reason in the server log.
    return { error: `Couldn't send the link right now. Try again in a few minutes. Reference ${logAuthFailure("password reset email", error)}.`, email };
  }
  return { sent: true, email };
}

/** Sets the new password for the person who opened the reset link, then signs out their other devices. */
export async function setNewPassword(_prev: ResetState, form: FormData): Promise<ResetState> {
  const supabase = await authClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  const resetFor = await recoveryUserId();
  if (!userId || !resetFor || resetFor !== userId) return { expired: true };

  const parsed = newPassword.safeParse({ password: form.get("password"), confirm: form.get("confirm") });
  if (!parsed.success) {
    const fieldErrors: ResetState["fieldErrors"] = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] === "confirm" ? "confirm" : "password";
      fieldErrors[key] ??= issue.message;
    }
    return { fieldErrors };
  }

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    if (error.code === "same_password") return { fieldErrors: { password: "Choose a password different from your current one." } };
    if (error.code === "weak_password") return { fieldErrors: { password: weakPasswordMessage(error) } };
    if (error.status === 401 || error.code === "session_not_found" || error.code === "session_expired") return { expired: true };
    return { error: describeAuthFailure("password update", error) };
  }

  // Other sessions on this account (another device, a stolen session) lose their refresh
  // tokens, so they end when their current access token expires (at most 1 hour).
  await supabase.auth.signOut({ scope: "others" });
  await clearRecoveryCookie();
  return { redirectTo: "/" };
}

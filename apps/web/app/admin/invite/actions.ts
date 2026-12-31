"use server";

import { acceptInvite, isAppError, previewInvite } from "@repo/core";
import { pools } from "@/lib/server/db";
import { serverEnv } from "@/lib/server/env";
import { getInviteAccount } from "@/lib/server/session";
import { authClient } from "@/lib/server/supabase";
import { newPassword } from "@/lib/auth/passwords";
import { describeAuthFailure, weakPasswordMessage } from "@/lib/server/auth-errors";

// No redirect() here (ADR-018): actions return where to go and the client navigates.

export type InviteActionState = { error?: string; checkEmail?: boolean; redirectTo?: string };

const invitePath = (token: string) => `/invite/${token}`;

/** Accepts the invitation as the signed-in account; core checks the verified email matches. */
export async function acceptInviteAction(token: string): Promise<InviteActionState> {
  const account = await getInviteAccount();
  if (!account) return { error: "Sign in first.", redirectTo: `/login?next=${encodeURIComponent(invitePath(token))}` };
  try {
    const { tenantId } = await acceptInvite(pools().platform, account, token);
    return { redirectTo: `/t/${tenantId}` };
  } catch (e) {
    if (isAppError(e)) return { error: e.message };
    throw e;
  }
}



/**
 * Creates the invited person's account. The email always comes from the invitation, never the
 * form. Where the Auth project requires confirmation (production), Supabase emails a link that
 * returns to /auth/confirm and then to this invite; otherwise the invite is accepted at once.
 */
export async function signUpForInviteAction(token: string, _prev: InviteActionState, form: FormData): Promise<InviteActionState> {
  const parsed = newPassword.safeParse({ password: form.get("password"), confirm: form.get("confirm") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check your password." };

  const invite = await previewInvite(pools().platform, token);
  if (!invite || invite.redeemedBy) return { error: "This invite link isn't valid anymore. Ask for a new one." };

  const env = serverEnv();
  const supabase = await authClient();
  const { data, error } = await supabase.auth.signUp({
    email: invite.email,
    password: parsed.data.password,
    options: { emailRedirectTo: `${env.ADMIN_URL}/auth/confirm?next=${encodeURIComponent(invitePath(token))}` },
  });
  if (error) {
    if (error.code === "user_already_exists" || error.code === "email_exists") {
      return { error: "An account with this email already exists. Sign in instead." };
    }
    if (error.code === "weak_password") return { error: weakPasswordMessage(error) };
    // Anything else (often "Error sending confirmation email" when SMTP is misconfigured):
    // an explanation plus a reference that matches the server log line.
    return { error: describeAuthFailure("invite sign-up", error) };
  }
  // With confirmation on, an existing email comes back as a user with no identities.
  if (data.user && data.user.identities?.length === 0) {
    return { error: "An account with this email already exists. Sign in instead." };
  }
  if (!data.session || !data.user) return { checkEmail: true };

  // Signed in by the sign-up itself: accept with the account Auth just returned.
  try {
    const { tenantId } = await acceptInvite(pools().platform, {
      issuer: env.AUTH_EXPECTED_ISSUER,
      subject: data.user.id,
      email: data.user.email ?? null,
      emailVerified: !!data.user.email_confirmed_at,
    }, token);
    return { redirectTo: `/t/${tenantId}` };
  } catch (e) {
    if (isAppError(e)) return { error: e.message };
    throw e;
  }
}

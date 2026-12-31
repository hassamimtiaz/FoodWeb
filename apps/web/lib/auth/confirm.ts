import "server-only";
import type { NextRequest } from "next/server";
import { safeNext } from "@/lib/auth/safe-next";
import { setRecoveryCookie } from "@/lib/auth/recovery";
import { logAuthFailure } from "@/lib/server/auth-errors";
import { authClient } from "@/lib/server/supabase";

const redirect = (location: string) =>
  new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

/**
 * Return point for Supabase Auth email links on a staff host (admin or platform).
 * - Sign-up confirmation: the PKCE `code` (default templates) or `token_hash` with type
 *   `signup`/`email`; then on to `next`, a same-site path only (spec 7.3).
 * - Password reset: `token_hash` with type `recovery`. Signs the person in on this host and
 *   marks the session as a reset, then opens /reset-password. A used or expired link goes to
 *   /forgot-password with a note.
 * A sign-up link that fails goes to /login with a note and a reference to the server log line.
 * Redirects are relative, so they stay on this host.
 */
export async function handleAuthConfirm(request: NextRequest): Promise<Response> {
  const params = request.nextUrl.searchParams;
  const supabase = await authClient();
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type");

  if (tokenHash && type === "recovery") {
    const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (error || !data.user) {
      logAuthFailure("email link", error ?? new Error("no user for recovery link"));
      return redirect("/forgot-password?expired=1");
    }
    await setRecoveryCookie(data.user.id);
    return redirect("/reset-password");
  }

  const next = safeNext(params.get("next"));
  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && (type === "signup" || type === "email")
      ? await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
      : { error: new Error("missing parameters") };
  if (!error) return redirect(next);
  const ref = logAuthFailure("email link", error);
  return redirect(`/login?next=${encodeURIComponent(next)}&link=failed&ref=${ref}`);
}

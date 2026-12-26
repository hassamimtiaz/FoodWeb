import type { NextRequest } from "next/server";
import { safeNext } from "@/lib/auth/safe-next";
import { authClient } from "@/lib/server/supabase";

/**
 * Return point for Supabase Auth email links (sign-up confirmation) on the admin host.
 * Accepts the PKCE `code` (default Supabase templates) or `token_hash` + `type` (custom
 * templates), sets the session cookie, then sends the person to `next`: a same-site path
 * only (spec 7.3). The redirect is a relative Location, so it stays on this host.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const next = safeNext(params.get("next"));
  const supabase = await authClient();

  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  const { error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && (type === "signup" || type === "email")
      ? await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
      : { error: new Error("missing parameters") };

  const location = error ? `/login?next=${encodeURIComponent(next)}` : next;
  return new Response(null, { status: 303, headers: { Location: location, "Cache-Control": "no-store" } });
}

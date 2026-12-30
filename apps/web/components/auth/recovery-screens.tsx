import "server-only";
import { recoveryUserId, type Portal } from "@/lib/auth/recovery";
import { serverEnv } from "@/lib/server/env";
import { authClient } from "@/lib/server/supabase";
import { ForgotPasswordForm } from "./forgot-password-form";
import { LoginScreen } from "./login-screen";
import { PORTAL_COPY } from "./portal-copy";
import { ExpiredLink, ResetPasswordForm } from "./reset-password-form";

/** "Reset your password": ask for the email (both staff portals). */
export function ForgotPasswordScreen({ portal, expired }: { portal: Portal; expired: boolean }) {
  return (
    <LoginScreen
      productName={serverEnv().PRODUCT_NAME}
      title="Reset your password"
      description="Enter the email you sign in with. We'll send you a link to choose a new password."
      headline={PORTAL_COPY[portal].headline}
      points={[...PORTAL_COPY[portal].points]}
    >
      <ForgotPasswordForm expired={expired} />
    </LoginScreen>
  );
}

/**
 * "Choose a new password". Only after opening a reset link on this host: the session must be
 * the one the link signed in (RECOVERY_COOKIE), not an ordinary sign-in.
 */
export async function ResetPasswordScreen({ portal }: { portal: Portal }) {
  const { data } = await (await authClient()).auth.getClaims();
  const claims = data?.claims;
  const resetFor = await recoveryUserId();
  const valid = !!claims?.sub && claims.sub === resetFor && typeof claims.email === "string";
  return (
    <LoginScreen
      productName={serverEnv().PRODUCT_NAME}
      title={valid ? "Choose a new password" : "Reset your password"}
      description={valid ? "Pick a password you don't use anywhere else." : "This link can't be used any more."}
      headline={PORTAL_COPY[portal].headline}
      points={[...PORTAL_COPY[portal].points]}
    >
      {valid ? <ResetPasswordForm email={claims.email as string} /> : <ExpiredLink />}
    </LoginScreen>
  );
}

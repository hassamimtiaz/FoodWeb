"use server";

import { z } from "zod";
import { describeAuthFailure } from "@/lib/server/auth-errors";
import { authClient } from "@/lib/server/supabase";
import { safeNext } from "./safe-next";

// No redirect() in server actions (ADR-018): it renders the destination in the same
// request, which skips proxy.ts and its host rewrite. Return the destination instead;
// the form navigates there, and that request goes through the proxy.
// `email` comes back on failure so the form can keep it (React resets the form after an action).
export type LoginState = { error?: string; email?: string; redirectTo?: string };

const schema = z.object({ email: z.email(), password: z.string().min(1).max(200) });


export async function signIn(_prev: LoginState, form: FormData): Promise<LoginState> {
  const rawEmail = form.get("email");
  const email = typeof rawEmail === "string" ? rawEmail.slice(0, 320) : "";
  const parsed = schema.safeParse({ email, password: form.get("password") });
  if (!parsed.success) return { error: "Enter your email and password.", email };

  const supabase = await authClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    if (error.code === "invalid_credentials") return { error: "Wrong email or password.", email };
    if (error.code === "email_not_confirmed") {
      return { error: "Confirm your email first: open the link we sent when you created your account.", email };
    }
    return { error: describeAuthFailure("sign-in", error), email };
  }
  return { redirectTo: safeNext(form.get("next")) };
}

/** `next`: where to return after signing in again (same-site paths only). */
export async function signOut(next?: string): Promise<{ redirectTo: string }> {
  const supabase = await authClient();
  await supabase.auth.signOut({ scope: "local" });
  const back = next ? safeNext(next) : "/";
  return { redirectTo: back === "/" ? "/login" : `/login?next=${encodeURIComponent(back)}` };
}

"use server";

import { z } from "zod";
import { authClient } from "@/lib/server/supabase";

// No redirect() in server actions (ADR-018): it renders the destination in the same
// request, which skips proxy.ts and its host rewrite. Return the destination instead;
// the form navigates there, and that request goes through the proxy.
// `email` comes back on failure so the form can keep it (React resets the form after an action).
export type LoginState = { error?: string; email?: string; redirectTo?: string };

const schema = z.object({ email: z.email(), password: z.string().min(1).max(200) });

/** Only same-site relative paths, so a crafted link can't send people elsewhere (spec 6.1). */
function safeNext(value: FormDataEntryValue | null): string {
  return typeof value === "string" && /^\/(?![/\\])[\w\-/]*$/.test(value) ? value : "/";
}

export async function signIn(_prev: LoginState, form: FormData): Promise<LoginState> {
  const rawEmail = form.get("email");
  const email = typeof rawEmail === "string" ? rawEmail.slice(0, 320) : "";
  const parsed = schema.safeParse({ email, password: form.get("password") });
  if (!parsed.success) return { error: "Enter your email and password.", email };

  const supabase = await authClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    return { error: error.code === "invalid_credentials" ? "Wrong email or password." : "Couldn't sign you in. Try again.", email };
  }
  return { redirectTo: safeNext(form.get("next")) };
}

export async function signOut(): Promise<{ redirectTo: string }> {
  const supabase = await authClient();
  await supabase.auth.signOut({ scope: "local" });
  return { redirectTo: "/login" };
}

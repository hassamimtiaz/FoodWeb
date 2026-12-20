"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { authClient } from "@/lib/server/supabase";

export type LoginState = { error?: string };

const schema = z.object({ email: z.email(), password: z.string().min(1).max(200) });

/** Only same-site relative paths, so a crafted link can't send people elsewhere (spec 6.1). */
function safeNext(value: FormDataEntryValue | null): string {
  return typeof value === "string" && /^\/(?![/\\])[\w\-/]*$/.test(value) ? value : "/";
}

export async function signIn(_prev: LoginState, form: FormData): Promise<LoginState> {
  const parsed = schema.safeParse({ email: form.get("email"), password: form.get("password") });
  if (!parsed.success) return { error: "Enter your email and password." };

  const supabase = await authClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: error.code === "invalid_credentials" ? "Wrong email or password." : "Couldn't sign you in. Try again." };
  redirect(safeNext(form.get("next")));
}

export async function signOut() {
  const supabase = await authClient();
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}

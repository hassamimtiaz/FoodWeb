"use client";

import { useActionState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Alert, Button, Field, SpinnerIcon } from "@/components/ui";
import { signIn, type LoginState } from "@/lib/auth/actions";

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [state, action, pending] = useActionState<LoginState, FormData>(signIn, {});

  // Navigate on the client so the request passes through proxy.ts (see actions.ts).
  useEffect(() => {
    if (state.redirectTo) router.replace(state.redirectTo);
  }, [state.redirectTo, router]);

  const busy = pending || !!state.redirectTo;
  return (
    <form action={action} className="space-y-5">
      <input type="hidden" name="next" value={next} />
      {state.error && (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      )}
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        placeholder="you@restaurant.com"
        defaultValue={state.email}
        key={state.email ?? ""}
        required
        aria-invalid={state.error ? true : undefined}
      />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        aria-invalid={state.error ? true : undefined}
      />
      <p className="-mt-2 text-right text-sm">
        <Link href="/forgot-password" className="font-medium text-accent hover:underline">
          Forgot password?
        </Link>
      </p>
      <Button type="submit" size="lg" block disabled={busy}>
        {busy && <SpinnerIcon />}
        {busy ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}

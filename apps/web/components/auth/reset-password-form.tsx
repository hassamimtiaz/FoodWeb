"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Field, SpinnerIcon, buttonStyles } from "@/components/ui";
import { setNewPassword, type ResetState } from "@/lib/auth/recovery-actions";

/** New password for the account whose reset link was just opened. */
export function ResetPasswordForm({ email }: { email: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<ResetState>({});

  // Navigate on the client so the request passes through proxy.ts (ADR-018), straight after
  // the action rather than in an effect: saving clears the reset cookie, which re-renders this
  // page as "expired" and would replace the form before an effect ran.
  const action = (form: FormData) =>
    startTransition(async () => {
      const result = await setNewPassword({}, form);
      setState(result);
      if (result.redirectTo) {
        router.replace(result.redirectTo);
        router.refresh();
      }
    });

  if (state.expired) return <ExpiredLink />;

  const busy = pending || !!state.redirectTo;
  return (
    <form action={action} className="space-y-5">
      {state.error && (
        <Alert tone="danger" role="alert">
          {state.error}
        </Alert>
      )}
      <Field label="Email" type="email" value={email} readOnly disabled autoComplete="username" />
      <Field
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        hint="At least 8 characters."
        error={state.fieldErrors?.password}
      />
      <Field
        label="Confirm new password"
        name="confirm"
        type="password"
        autoComplete="new-password"
        required
        error={state.fieldErrors?.confirm}
      />
      <Button type="submit" size="lg" block disabled={busy}>
        {busy && <SpinnerIcon />}
        {busy ? "Saving…" : "Save new password"}
      </Button>
      <p className="text-xs text-ink-faint">You&apos;ll stay signed in here. Other devices signed in to this account are signed out within the hour.</p>
    </form>
  );
}

export function ExpiredLink() {
  return (
    <div className="space-y-6">
      <Alert tone="warning" role="alert" title="This reset link has expired or was already used">
        Reset links work once, for 1 hour, and the new password must be set within 15 minutes of opening one.
      </Alert>
      <Link href="/forgot-password" className={buttonStyles({ size: "lg", block: true })}>
        Get a new link
      </Link>
      <p className="text-center text-sm text-ink-muted">
        <Link href="/login" className="font-medium text-accent hover:underline">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { Alert, Button, Field, MailIcon, SpinnerIcon } from "@/components/ui";
import { requestPasswordReset, type ForgotState } from "@/lib/auth/recovery-actions";

/** Asks for the account's email and sends a reset link. Same answer whether or not the account exists. */
export function ForgotPasswordForm({ expired }: { expired: boolean }) {
  // "Try again" starts a fresh form (new action state) without reloading the page.
  const [round, setRound] = useState(0);
  return <RequestLink key={round} expired={expired && round === 0} onAgain={() => setRound((r) => r + 1)} />;
}

function RequestLink({ expired, onAgain }: { expired: boolean; onAgain: () => void }) {
  const [state, action, pending] = useActionState<ForgotState, FormData>(requestPasswordReset, {});

  if (state.sent) {
    return (
      <div className="space-y-6">
        <Alert tone="success" title="Check your email" role="status">
          If an account exists for <strong>{state.email}</strong>, we&apos;ve sent a link to reset its password. It works
          once, for 1 hour. You can open it on any device.
        </Alert>
        <p className="text-sm text-ink-muted">
          No email after a few minutes? Check your spam folder, or{" "}
          <button type="button" onClick={onAgain} className="font-medium text-accent hover:underline">
            try again
          </button>
          .
        </p>
        <BackToSignIn />
      </div>
    );
  }

  return (
    <form action={action} className="space-y-5">
      {expired && !state.error && (
        <Alert tone="warning" role="alert" title="That link has expired or was already used">
          Reset links work once, for 1 hour. Enter your email to get a new one.
        </Alert>
      )}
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
      <Button type="submit" size="lg" block disabled={pending}>
        {pending ? <SpinnerIcon /> : <MailIcon />}
        {pending ? "Sending…" : "Send reset link"}
      </Button>
      <BackToSignIn />
    </form>
  );
}

function BackToSignIn() {
  return (
    <p className="text-center text-sm text-ink-muted">
      Remembered it?{" "}
      <Link href="/login" className="font-medium text-accent hover:underline">
        Back to sign in
      </Link>
    </p>
  );
}

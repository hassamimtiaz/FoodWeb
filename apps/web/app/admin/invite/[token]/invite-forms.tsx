"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, CheckIcon, Field, MailIcon, SpinnerIcon } from "@/components/ui";
import { acceptInviteAction, signUpForInviteAction, type InviteActionState } from "../actions";

/**
 * Runs an invite action and navigates on the client, so the request passes through proxy.ts
 * (ADR-018). Navigation happens right after the action, not in an effect: signing up sets
 * cookies, which refreshes this page and may replace the form before an effect would run.
 */
function useInviteAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<InviteActionState>({});
  const run = (action: () => Promise<InviteActionState>) =>
    startTransition(async () => {
      const result = await action();
      setState(result);
      if (result.redirectTo) {
        router.replace(result.redirectTo);
        router.refresh();
      }
    });
  return { state, pending: pending || !!state.redirectTo, run };
}

/** New account for the invited email. The email is fixed: it comes from the invitation. */
export function SignUpForm({ token, email }: { token: string; email: string }) {
  const { state, pending: busy, run } = useInviteAction();

  if (state.checkEmail) {
    return (
      <Alert tone="success" title="Check your email">
        We sent a confirmation link to <strong>{email}</strong>. Open it on this device to finish accepting the invite.
      </Alert>
    );
  }
  return (
    <form action={(form) => run(() => signUpForInviteAction(token, {}, form))} className="space-y-4">
      {state.error && <Alert tone="danger" role="alert">{state.error}</Alert>}
      <Field label="Email" type="email" value={email} readOnly disabled autoComplete="username" />
      <Field label="Password" name="password" type="password" autoComplete="new-password" minLength={8} required hint="At least 8 characters." />
      <Field label="Confirm password" name="confirm" type="password" autoComplete="new-password" required />
      <Button type="submit" size="lg" block disabled={busy}>
        {busy ? <SpinnerIcon /> : <MailIcon />}
        {busy ? "Creating account…" : "Create account and accept"}
      </Button>
    </form>
  );
}

export function AcceptButton({ token }: { token: string }) {
  const { state, pending: busy, run } = useInviteAction();

  return (
    <div className="space-y-3">
      {state.error && <Alert tone="danger" role="alert">{state.error}</Alert>}
      <Button size="lg" block disabled={busy} onClick={() => run(() => acceptInviteAction(token))}>
        {busy ? <SpinnerIcon /> : <CheckIcon />}
        {busy ? "Accepting…" : "Accept invitation"}
      </Button>
    </div>
  );
}

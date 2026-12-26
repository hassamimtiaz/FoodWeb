"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, CopyIcon, CheckIcon, Field, MailIcon, SpinnerIcon, XIcon, inputStyles } from "@/components/ui";
import { revokeOwnerInviteAction, sendOwnerInviteAction, type InviteState } from "../actions";

/**
 * Sends a new owner invite. The link comes back once, to copy and share if the email
 * doesn't arrive; it isn't stored anywhere, so it can't be shown again later.
 */
export function SendInviteForm({ tenantId, email, label }: { tenantId: string; email: string; label: string }) {
  const router = useRouter();
  const [state, action, pending] = useActionState<InviteState, FormData>(sendOwnerInviteAction.bind(null, tenantId), {});

  // Refresh the status above (pending, email sent, expiry) once the invite exists.
  useEffect(() => {
    if (state.sent) router.refresh();
  }, [state.sent, router]);

  return (
    <div className="space-y-4">
      {state.sent && <NewLink sent={state.sent} />}
      <form action={action} className="space-y-3">
        {state.error && !state.fields && <Alert tone="danger" role="alert">{state.error}</Alert>}
        <Field
          label="Owner's email"
          name="email"
          type="email"
          autoComplete="off"
          defaultValue={state.email ?? email}
          key={state.email ?? email}
          error={state.fields?.email}
          hint="Only an account with this verified email can accept."
          required
        />
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? <SpinnerIcon /> : <MailIcon />}
          {pending ? "Sending…" : label}
        </Button>
      </form>
    </div>
  );
}

function NewLink({ sent }: { sent: NonNullable<InviteState["sent"]> }) {
  const [copied, setCopied] = useState(false);
  return (
    <Alert tone={sent.emailed ? "success" : "warning"} title={sent.emailed ? `Invite emailed to ${sent.email}` : "Invite created, email not sent"}>
      <p>
        {sent.emailed ? "You can also share this link yourself." : `${sent.reason ?? "The email wasn't sent."} Share this link with ${sent.email}.`}{" "}
        It&apos;s shown only now and works once.
      </p>
      <div className="mt-2 flex gap-2">
        <input
          readOnly
          aria-label="Invite link"
          value={sent.link}
          onFocus={(e) => e.currentTarget.select()}
          className={inputStyles + " h-9 font-mono text-xs"}
        />
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={async () => {
            await navigator.clipboard.writeText(sent.link);
            setCopied(true);
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
    </Alert>
  );
}

export function RevokeInviteButton({ invitationId }: { invitationId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await revokeOwnerInviteAction(invitationId);
            setError(result.error);
            router.refresh();
          })
        }
      >
        {pending ? <SpinnerIcon /> : <XIcon />}
        {pending ? "Revoking…" : "Revoke"}
      </Button>
      {error && <p role="alert" className="text-xs font-medium text-danger">{error}</p>}
    </div>
  );
}

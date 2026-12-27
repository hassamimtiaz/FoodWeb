"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { StatusAction, TenantStatus } from "@repo/core";
import { Alert, Button, Dialog, Field, SpinnerIcon, TextAreaField } from "@/components/ui";
import { changeStatusAction, type StatusChangeState } from "../actions";

const COPY: Record<StatusAction, { button: string; title: string; confirm: string; busy: string; variant: "danger" | "primary" }> = {
  suspend: { button: "Suspend", title: "Suspend this business?", confirm: "Suspend business", busy: "Suspending…", variant: "danger" },
  resume: { button: "Resume", title: "Resume this business?", confirm: "Resume business", busy: "Resuming…", variant: "primary" },
  archive: { button: "Archive", title: "Archive this business?", confirm: "Archive business", busy: "Archiving…", variant: "danger" },
};

const EFFECT: Record<StatusAction, string> = {
  suspend: "The storefront closes to customers and no new orders are accepted. Staff can still sign in to finish existing orders. You can resume it later.",
  resume: "The business becomes active again: the storefront reopens and new orders are accepted.",
  archive: "Nobody can open it any more, including its staff. Data is kept, the address stays reserved, and this can't be undone here.",
};

/** One button per action allowed from the current status, each confirmed in a dialog. */
export function StatusActions({ tenantId, slug, status, actions }: {
  tenantId: string; slug: string; status: TenantStatus; actions: StatusAction[];
}) {
  const [open, setOpen] = useState<StatusAction | null>(null);
  if (actions.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((action) => (
        <Button key={action} size="sm" variant={action === "resume" ? "primary" : "secondary"} onClick={() => setOpen(action)}>
          {COPY[action].button}
        </Button>
      ))}
      {open && (
        <StatusDialog key={open} tenantId={tenantId} slug={slug} status={status} action={open} onClose={() => setOpen(null)} />
      )}
    </div>
  );
}

function StatusDialog({ tenantId, slug, status, action, onClose }: {
  tenantId: string; slug: string; status: TenantStatus; action: StatusAction; onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<StatusChangeState, FormData>(
    changeStatusAction.bind(null, tenantId, action, status), {});
  const copy = COPY[action];

  useEffect(() => {
    if (state.done) {
      onClose();
      router.refresh();
    }
  }, [state.done, onClose, router]);

  return (
    <Dialog open onClose={onClose} title={copy.title} description={EFFECT[action]}>
      <form action={formAction} className="space-y-4">
        {state.error && !state.fields && <Alert tone="danger" role="alert">{state.error}</Alert>}
        <TextAreaField
          label={action === "resume" ? "Note (optional)" : "Reason"}
          name="reason"
          defaultValue={state.values?.reason}
          error={state.fields?.reason}
          hint="Recorded in the audit log and shown on this page."
          maxLength={500}
          required={action !== "resume"}
          autoFocus
        />
        {action === "archive" && (
          <Field
            label={`Type ${slug} to confirm`}
            name="confirmSlug"
            autoComplete="off"
            spellCheck={false}
            defaultValue={state.values?.confirmSlug}
            error={state.fields?.confirmSlug}
            required
          />
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={copy.variant} disabled={pending}>
            {pending && <SpinnerIcon />}
            {pending ? copy.busy : copy.confirm}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

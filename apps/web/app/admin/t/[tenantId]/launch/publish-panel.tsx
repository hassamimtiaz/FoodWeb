"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, CheckboxField, Dialog, SpinnerIcon } from "@/components/ui";
import { publishStorefrontAction, type PublishStorefrontState } from "./actions";

/** The owner's Publish button, confirmed in a dialog with the agreed wording. */
export function PublishPanel({ tenantId, ready, confirmationText, storefrontHost }: {
  tenantId: string; ready: boolean; confirmationText: string; storefrontHost: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)} disabled={!ready}>Publish storefront</Button>
      {open && (
        <PublishDialog tenantId={tenantId} confirmationText={confirmationText} storefrontHost={storefrontHost} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function PublishDialog({ tenantId, confirmationText, storefrontHost, onClose }: {
  tenantId: string; confirmationText: string; storefrontHost: string | null; onClose: () => void;
}) {
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [state, setState] = useState<PublishStorefrontState>({});
  const [pending, startTransition] = useTransition();

  return (
    <Dialog
      open
      onClose={onClose}
      title="Open your storefront?"
      description={`Customers will be able to see your menu${storefrontHost ? ` at ${storefrontHost}` : ""}. You can pause ordering per branch at any time.`}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          startTransition(async () => {
            const result = await publishStorefrontAction(tenantId, confirmed);
            setState(result);
            if (result.done) {
              onClose();
              router.refresh();
            }
          });
        }}
      >
        {state.error && !state.fields && <Alert tone="danger" role="alert">{state.error}</Alert>}
        <div>
          <CheckboxField
            label={confirmationText}
            name="confirmed"
            checked={confirmed}
            onChange={(e) => { setConfirmed(e.target.checked); setState({}); }}
            aria-invalid={state.fields?.confirmed ? true : undefined}
            autoFocus
          />
          {state.fields?.confirmed && <p className="mt-1.5 text-xs text-danger">{state.fields.confirmed}</p>}
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending}>
            {pending && <SpinnerIcon />}
            {pending ? "Publishing…" : "Publish storefront"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

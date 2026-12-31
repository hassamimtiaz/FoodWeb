"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Dialog, Field, SpinnerIcon } from "@/components/ui";
import { changeAddressAction, type AddressState } from "../actions";
import { AddressKindChoice, DOMAIN_HINT, type AddressKind } from "../address-choice";

/** "Change" on the Storefront address row: a dialog with the same two choices as creation (ADR-024). */
export function ChangeAddress({ tenantId, current, baseDomain }: { tenantId: string; current: string | null; baseDomain: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Change</Button>
      {open && <AddressDialog tenantId={tenantId} current={current} baseDomain={baseDomain} onClose={() => setOpen(false)} />}
    </>
  );
}

function AddressDialog({ tenantId, current, baseDomain, onClose }: {
  tenantId: string; current: string | null; baseDomain: string; onClose: () => void;
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<AddressState, FormData>(changeAddressAction.bind(null, tenantId), {});
  const suffix = `.${baseDomain}`;
  const isSub = !!current?.endsWith(suffix);
  const [kind, setKind] = useState<AddressKind>(state.values?.addressType === "subdomain" || (!state.values && isSub) ? "subdomain" : "custom");
  // After a refused save, the other kind's box keeps the current address instead of going blank.
  const [subdomain, setSubdomain] = useState(state.values?.subdomain || (isSub ? current!.slice(0, -suffix.length) : ""));
  const [domain, setDomain] = useState(state.values?.domain || (current && !isSub ? current : ""));
  const f = state.fields ?? {};

  useEffect(() => {
    if (state.saved) {
      onClose();
      router.refresh();
    }
  }, [state.saved, onClose, router]);

  return (
    <Dialog
      open
      onClose={onClose}
      // Rendered inside the detail row's right-aligned value; the dialog reads left to right.
      className="text-left"
      title="Change storefront address"
      description="The new address becomes the storefront's only address. The old one stops working straight away."
    >
      <form action={action} className="space-y-5">
        {state.error && !state.fields && <Alert tone="danger" role="alert">{state.error}</Alert>}
        <AddressKindChoice value={kind} onChange={setKind} baseDomain={baseDomain} error={f.addressType} />
        {kind === "custom" ? (
          <Field
            label="Domain" name="domain" required maxLength={260} autoCapitalize="none" spellCheck={false} inputMode="url"
            placeholder="restaurant.com" value={domain} onChange={(e) => setDomain(e.target.value)} hint={DOMAIN_HINT} error={f.domain}
          />
        ) : (
          <Field
            label="Subdomain" name="subdomain" required maxLength={40} autoCapitalize="none" spellCheck={false}
            placeholder="food-web" suffix={suffix} value={subdomain} onChange={(e) => setSubdomain(e.target.value.toLowerCase())}
            hint="Lowercase letters, numbers and hyphens." error={f.subdomain}
          />
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending}>
            {pending && <SpinnerIcon />}
            {pending ? "Saving…" : "Save address"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

"use client";

import { RadioField } from "@/components/ui";

export type AddressKind = "subdomain" | "custom";

/**
 * The two kinds of storefront address (ADR-024), as a radio group named `addressType`.
 * The caller shows the matching field below it.
 */
export function AddressKindChoice({ value, onChange, baseDomain, error }: {
  value: AddressKind;
  onChange: (kind: AddressKind) => void;
  baseDomain: string;
  error?: string;
}) {
  return (
    <fieldset>
      <legend className="mb-3 text-sm font-medium text-ink">Storefront address</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <RadioField
          name="addressType" value="custom" checked={value === "custom"} onChange={() => onChange("custom")}
          label="Own domain" hint={`The restaurant's own domain, like ${baseDomain} or restaurant.com.`}
          className="rounded-lg border border-line p-3"
        />
        <RadioField
          name="addressType" value="subdomain" checked={value === "subdomain"} onChange={() => onChange("subdomain")}
          label="Subdomain" hint={`A name in front of ${baseDomain}, like burgerhub.${baseDomain}.`}
          className="rounded-lg border border-line p-3"
        />
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
    </fieldset>
  );
}

/** Reminder shown with a domain: the app can't connect it to hosting or DNS by itself yet. */
export const DOMAIN_HINT = "Without https:// or www. Also add it in Vercel → Domains and point its DNS at Vercel.";

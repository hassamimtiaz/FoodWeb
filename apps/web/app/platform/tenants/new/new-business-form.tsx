"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Field, SelectField, SpinnerIcon } from "@/components/ui";
import { createBusinessAction, type NewBusinessState } from "../actions";

/** Suggests a storefront address from the business name: "Food Web" -> "food-web". */
function suggestSlug(name: string) {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
}

export function NewBusinessForm({
  idempotencyKey,
  baseDomain,
  currencies,
  timeZones,
}: {
  idempotencyKey: string;
  baseDomain: string;
  currencies: readonly string[];
  timeZones: string[];
}) {
  const router = useRouter();
  const [state, action, pending] = useActionState<NewBusinessState, FormData>(createBusinessAction, {});
  const v = state.values ?? {};
  const [name, setName] = useState(v.name ?? "");
  const [slug, setSlug] = useState(v.slug ?? "");
  const [slugEdited, setSlugEdited] = useState(false);

  useEffect(() => {
    if (state.redirectTo) router.replace(state.redirectTo);
  }, [state.redirectTo, router]);

  const busy = pending || !!state.redirectTo;
  const f = state.fields ?? {};
  // React resets uncontrolled fields after an action; `key` re-applies the submitted values.
  const k = JSON.stringify(v);

  return (
    <form action={action} className="space-y-6" noValidate>
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      {state.error && <Alert tone="danger" role="alert">{state.error}</Alert>}

      <fieldset className="space-y-5">
        <legend className="mb-4 text-sm font-semibold text-ink">Business</legend>
        <Field
          label="Business name"
          name="name"
          required
          maxLength={100}
          autoComplete="organization"
          placeholder="e.g. Food Web"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            if (!slugEdited) setSlug(suggestSlug(e.target.value));
          }}
          error={f.name}
        />
        <Field
          label="Storefront address"
          name="slug"
          required
          maxLength={40}
          autoCapitalize="none"
          spellCheck={false}
          placeholder="food-web"
          suffix={`.${baseDomain}`}
          value={slug}
          onChange={(e) => {
            setSlugEdited(true);
            setSlug(e.target.value.toLowerCase());
          }}
          hint="Lowercase letters, numbers and hyphens. It can't be changed later in this version."
          error={f.slug}
        />
      </fieldset>

      <div className="border-t border-line" />
      <fieldset className="space-y-5" key={k}>
        <legend className="mb-4 text-sm font-semibold text-ink">Owner and region</legend>
        <Field
          label="Owner's email"
          name="ownerEmail"
          type="email"
          required
          autoComplete="off"
          placeholder="owner@restaurant.com"
          defaultValue={v.ownerEmail}
          hint="The owner gets an invitation at this address."
          error={f.ownerEmail}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <SelectField label="Currency" name="currency" defaultValue={v.currency ?? "PKR"} error={f.currency}>
            {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
          </SelectField>
          <SelectField label="Time zone" name="timezone" defaultValue={v.timezone ?? "Asia/Karachi"} error={f.timezone}>
            {timeZones.map((tz) => <option key={tz} value={tz}>{tz.replaceAll("_", " ")}</option>)}
          </SelectField>
        </div>
      </fieldset>

      <div className="flex items-center justify-end gap-3 border-t border-line pt-6">
        <Button type="submit" disabled={busy}>
          {busy && <SpinnerIcon />}
          {busy ? "Creating…" : "Create business"}
        </Button>
      </div>
    </form>
  );
}

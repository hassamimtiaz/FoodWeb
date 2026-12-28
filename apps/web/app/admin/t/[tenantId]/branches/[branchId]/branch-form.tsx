"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { AdminBranch } from "@repo/core";
import { minorToInput } from "@repo/core/money";
import { Alert, Button, Card, CardHeader, CheckboxField, Field, SpinnerIcon, TextAreaField } from "@/components/ui";
import { saveBranchAction, type FormState } from "../actions";

/** Name, address and how the branch takes orders. Controlled inputs survive a failed save. */
export function BranchForm({ tenantId, branch, currency }: { tenantId: string; branch: AdminBranch; currency: string }) {
  const router = useRouter();
  const [state, setState] = useState<FormState>({});
  const [saving, startSave] = useTransition();
  const [name, setName] = useState(branch.name);
  const [address, setAddress] = useState(branch.address ?? "");
  const [pickup, setPickup] = useState(branch.pickupEnabled);
  const [delivery, setDelivery] = useState(branch.deliveryEnabled);
  const [minOrder, setMinOrder] = useState(minorToInput(branch.minOrderMinor));
  const [deliveryFee, setDeliveryFee] = useState(minorToInput(branch.deliveryFeeMinor));
  const [paused, setPaused] = useState(branch.orderingPaused);

  // Submitted by hand (see components/ui/README.md, "Forms"): React's reset after a form
  // action would show stale checkbox states.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startSave(async () => {
      const result = await saveBranchAction(tenantId, branch.id, {}, data);
      setState(result);
      if (result.savedAt) router.refresh();
    });
  };
  const fields = state.fields ?? {};

  return (
    <form onSubmit={submit} noValidate>
      <Card>
        <CardHeader title="Details and ordering" />
        <div className="space-y-5 p-5">
          {state.error && <Alert tone="danger" role="alert">{state.error}</Alert>}
          {state.savedAt && !saving && <Alert tone="success" role="status">Branch saved.</Alert>}
          <Field label="Name" name="name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} error={fields.name} />
          <TextAreaField
            label="Address"
            hint="Shown to customers for pickup."
            name="address"
            rows={2}
            maxLength={300}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            error={fields.address}
          />
          <fieldset className="space-y-3">
            <legend className="mb-1 text-sm font-medium text-ink">Order methods</legend>
            <CheckboxField label="Pickup" hint="Customers collect their order." name="pickupEnabled" checked={pickup} onChange={(e) => setPickup(e.target.checked)} />
            <CheckboxField label="Delivery" hint="You deliver to the customer." name="deliveryEnabled" checked={delivery} onChange={(e) => setDelivery(e.target.checked)} />
            {fields.pickupEnabled && <p className="text-xs font-medium text-danger">{fields.pickupEnabled}</p>}
          </fieldset>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              label="Minimum order"
              hint="0 for no minimum."
              name="minOrder"
              inputMode="decimal"
              suffix={currency}
              value={minOrder}
              onChange={(e) => setMinOrder(e.target.value)}
              error={fields.minOrderMinor}
            />
            <Field
              label="Delivery fee"
              hint="Added to delivery orders."
              name="deliveryFee"
              inputMode="decimal"
              suffix={currency}
              value={deliveryFee}
              onChange={(e) => setDeliveryFee(e.target.value)}
              error={fields.deliveryFeeMinor}
            />
          </div>
          <CheckboxField
            label="Pause online ordering"
            hint="Customers can still see the menu but can't order, whatever the opening hours say. Turn it off to take orders again."
            name="orderingPaused"
            checked={paused}
            onChange={(e) => setPaused(e.target.checked)}
          />
          <Button type="submit" disabled={saving}>{saving && <SpinnerIcon />} Save branch</Button>
        </div>
      </Card>
    </form>
  );
}

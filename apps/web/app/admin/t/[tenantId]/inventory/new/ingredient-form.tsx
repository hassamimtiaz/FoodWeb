"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { BASE_UNITS, BASE_UNIT_LABEL } from "@repo/core/inventory-units";
import { Alert, Button, Card, Field, RadioField, SelectField, SpinnerIcon } from "@/components/ui";
import { createIngredientAction, type FormState } from "../actions";

export function IngredientForm({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("piece");
  const [kind, setKind] = useState("purchased");
  const fields = state.fields ?? {};

  // Submitted by hand so typed values survive a failed save (React resets a form after its action).
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startTransition(async () => {
      const result = await createIngredientAction(tenantId, {}, data);
      setState(result);
      if (result.redirectTo) {
        router.push(result.redirectTo);
        router.refresh();
      }
    });
  };

  return (
    <form onSubmit={submit} noValidate>
      <Card className="space-y-5 p-5">
        {state.error && !state.fields && <Alert tone="danger" role="alert">{state.error}</Alert>}
        <Field label="Name" name="name" maxLength={80} required autoFocus value={name} onChange={(e) => setName(e.target.value)}
          error={fields.name} placeholder="e.g. Shami" />
        <SelectField label="Measured in" name="unit" value={unit} onChange={(e) => setUnit(e.target.value)} error={fields.unit}
          hint="You can type kg or litres later; stock is kept in grams or millilitres. This can't be changed afterwards.">
          {BASE_UNITS.map((u) => <option key={u} value={u}>{BASE_UNIT_LABEL[u]}</option>)}
        </SelectField>
        <fieldset className="space-y-3">
          <legend className="mb-1 text-sm font-medium text-ink">Where it comes from</legend>
          <RadioField name="kind" value="purchased" label="Bought" hint="From a supplier, e.g. buns, eggs, cooking oil."
            checked={kind === "purchased"} onChange={() => setKind("purchased")} />
          <RadioField name="kind" value="prepared" label="Made in-house" hint="E.g. shami or garlic sauce. Recipes for batches come next."
            checked={kind === "prepared"} onChange={() => setKind("prepared")} />
          {fields.kind && <p className="text-xs text-danger">{fields.kind}</p>}
        </fieldset>
        <div className="flex justify-end border-t border-line pt-5">
          <Button type="submit" disabled={pending}>{pending && <SpinnerIcon />} Add ingredient</Button>
        </div>
      </Card>
    </form>
  );
}

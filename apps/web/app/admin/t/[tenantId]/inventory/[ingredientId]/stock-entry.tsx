"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { ENTRY_UNIT_LABEL, WASTE_REASONS, type EntryUnit } from "@repo/core/inventory-units";
import { Alert, Button, Card, Field, SelectField, SpinnerIcon, TextAreaField, cn } from "@/components/ui";
import { recordCountAction, recordPurchaseAction, recordWasteAction, type FormState } from "../actions";
import { REASON_LABEL } from "../format";

type Mode = "purchase" | "waste" | "count";
const TITLES: Record<Mode, { tab: string; button: string; hint: string }> = {
  purchase: { tab: "Purchase", button: "Record purchase", hint: "Stock you bought. The average cost updates from what you paid." },
  waste: { tab: "Waste", button: "Record waste", hint: "Stock thrown away. It's valued at the average cost." },
  count: { tab: "Count", button: "Save count", hint: "What's actually there. The difference is recorded in the history." },
};

/** Purchase, waste and count forms for one ingredient at one branch. Kitchen staff see Waste only. */
export function StockEntry({ tenantId, entry, units, canManage, currency }: {
  tenantId: string;
  entry: { ingredientId: string; branchId: string };
  units: EntryUnit[];
  canManage: boolean;
  currency: string;
}) {
  const router = useRouter();
  const modes: Mode[] = canManage ? ["purchase", "waste", "count"] : ["waste"];
  const [mode, setMode] = useState<Mode>(modes[0]!);
  const [state, setState] = useState<FormState>({});
  const [pending, startTransition] = useTransition();
  const [values, setValues] = useState({ quantity: "", unit: units[0]!, total: "", supplier: "", reason: "dropped", note: "" });
  const set = (key: keyof typeof values) => (e: { target: { value: string } }) => {
    setValues((v) => ({ ...v, [key]: e.target.value }));
    setState((s) => (s.fields?.[key] ? { ...s, fields: { ...s.fields, [key]: "" } } : s));
  };
  const fields = state.fields ?? {};
  const choose = (m: Mode) => {
    setMode(m);
    setState({});
  };

  // Submitted by hand so typed values survive a failed save (React resets a form after its action).
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const action = mode === "purchase" ? recordPurchaseAction : mode === "waste" ? recordWasteAction : recordCountAction;
    startTransition(async () => {
      const result = await action(tenantId, entry, {}, data);
      setState(result);
      if (result.savedAt) {
        setValues((v) => ({ ...v, quantity: "", total: "", supplier: "", note: "" }));
        router.refresh();
      }
    });
  };

  return (
    <Card>
      {modes.length > 1 && (
        <div role="tablist" aria-label="Kind of entry" className="flex gap-1 border-b border-line px-3 pt-3">
          {modes.map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => choose(m)}
              className={cn("-mb-px rounded-t-control border-b-2 px-3 py-2 text-sm font-medium",
                mode === m ? "border-accent text-ink" : "border-transparent text-ink-muted hover:text-ink")}>
              {TITLES[m].tab}
            </button>
          ))}
        </div>
      )}
      <form onSubmit={submit} noValidate className="space-y-4 p-5" aria-label={TITLES[mode].button}>
        {modes.length === 1 && <h2 className="text-sm font-semibold text-ink">Record waste</h2>}
        <p className="text-xs text-ink-faint">{TITLES[mode].hint}</p>
        {state.error && !state.fields && <Alert tone="danger" role="alert">{state.error}</Alert>}
        {state.fields?.form && <Alert tone="danger" role="alert">{state.fields.form}</Alert>}
        {state.message && state.savedAt && <Alert tone="success" role="status">{state.message}</Alert>}

        <div className="grid grid-cols-[minmax(0,1fr)_6rem] gap-3">
          <Field label={mode === "count" ? "Counted" : "Quantity"} name="quantity" inputMode="decimal" autoComplete="off"
            value={values.quantity} onChange={set("quantity")} error={fields.quantity} />
          <SelectField label="Unit" name="unit" value={values.unit} onChange={set("unit")} error={fields.unit}>
            {units.map((u) => <option key={u} value={u}>{ENTRY_UNIT_LABEL[u]}</option>)}
          </SelectField>
        </div>

        {mode === "purchase" && (
          <>
            <Field label="Total paid" name="total" inputMode="decimal" autoComplete="off" suffix={currency}
              value={values.total} onChange={set("total")} error={fields.totalMinor} hint="What you paid for all of it." />
            <Field label="Supplier" name="supplier" maxLength={120} value={values.supplier} onChange={set("supplier")}
              error={fields.supplier} hint="Optional." />
          </>
        )}
        {mode === "waste" && (
          <SelectField label="Reason" name="reason" value={values.reason} onChange={set("reason")} error={fields.reason}>
            {WASTE_REASONS.map((r) => <option key={r} value={r}>{REASON_LABEL[r]}</option>)}
          </SelectField>
        )}
        <TextAreaField label="Note" name="note" maxLength={300} rows={2} value={values.note} onChange={set("note")}
          error={fields.note} hint="Optional." />

        <div className="flex justify-end">
          <Button type="submit" disabled={pending}>{pending && <SpinnerIcon />} {TITLES[mode].button}</Button>
        </div>
      </form>
    </Card>
  );
}

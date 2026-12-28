"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Card, CardHeader, Field, SpinnerIcon, XIcon } from "@/components/ui";
import { addClosureAction, removeClosureAction, type FormState } from "../actions";

/** A closure as the page shows it: first and last closed day, in the business's time zone. */
export type ClosureRow = { id: string; days: string; reason: string | null };

export function Closures({ tenantId, branchId, closures, today }: {
  tenantId: string; branchId: string; closures: ClosureRow[]; today: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<FormState>({});
  const [adding, startAdd] = useTransition();
  const [removing, startRemove] = useTransition();
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const fields = state.fields ?? {};

  // Submitted by hand so typed values survive a failed save (React resets a form after its action).
  const add = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startAdd(async () => {
      const result = await addClosureAction(tenantId, branchId, {}, data);
      setState(result);
      if (result.savedAt) {
        setFrom("");
        setTo("");
        setReason("");
        router.refresh();
      }
    });
  };

  const remove = (id: string) =>
    startRemove(async () => {
      setRemoveError(null);
      const result = await removeClosureAction(tenantId, branchId, id);
      if (result.error) return setRemoveError(result.error);
      router.refresh();
    });

  return (
    <Card>
      <CardHeader title="Closures" description="Whole days the branch is closed, such as public holidays. Customers can't order on these days." />
      <div className="space-y-5 p-5">
        {closures.length === 0 ? (
          <p className="text-sm text-ink-faint">No closures planned.</p>
        ) : (
          <ul className="divide-y divide-line rounded-control border border-line" aria-label="Planned closures">
            {closures.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-ink">{c.days}</span>
                  {c.reason && <span className="block truncate text-xs text-ink-muted">{c.reason}</span>}
                </span>
                <Button size="sm" variant="ghost" disabled={removing} onClick={() => remove(c.id)} aria-label={`Remove closure ${c.days}`}>
                  <XIcon /> Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
        {removeError && <Alert tone="danger" role="alert">{removeError}</Alert>}

        <form onSubmit={add} noValidate className="space-y-4 border-t border-line pt-5">
          <h3 className="text-sm font-semibold text-ink">Add a closure</h3>
          {state.error && !state.fields && <Alert tone="danger" role="alert">{state.error}</Alert>}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="First day" name="from" type="date" min={today} value={from} onChange={(e) => setFrom(e.target.value)} error={fields.from} />
            <Field label="Last day" hint="Leave empty for one day." name="to" type="date" min={from || today} value={to}
              onChange={(e) => setTo(e.target.value)} error={fields.to} />
            <Field label="Reason" hint="Optional, e.g. Eid." name="reason" maxLength={100} value={reason}
              onChange={(e) => setReason(e.target.value)} error={fields.reason} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" variant="secondary" disabled={adding}>{adding && <SpinnerIcon />} Add closure</Button>
            {state.savedAt && !adding && <p role="status" className="text-sm text-success">Closure added.</p>}
          </div>
        </form>
      </div>
    </Card>
  );
}

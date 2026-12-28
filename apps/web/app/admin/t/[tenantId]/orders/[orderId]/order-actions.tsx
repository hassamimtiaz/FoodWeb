"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { STEP_LABEL, type OrderStatus } from "@repo/core/order-status";
import { Alert, Button, Dialog, RadioField, SpinnerIcon, TextAreaField } from "@/components/ui";
import { changeStatusAction, type StatusOptions, type StatusResult } from "../actions";

export type StepView = { to: OrderStatus; needsReason: boolean };

const REASON_COPY: Partial<Record<OrderStatus, { title: string; description: string; confirm: string }>> = {
  rejected: {
    title: "Reject this order?",
    description: "The customer sees that the order was rejected. Say why, for example an item ran out; staff see it in the order's history.",
    confirm: "Reject order",
  },
  cancelled: {
    title: "Cancel this order?",
    description: "The customer sees that the order was cancelled. Say why; staff see it in the order's history.",
    confirm: "Cancel order",
  },
};

/**
 * The next steps this person may take. The server checks every one again. `askCash`: the
 * order isn't paid and this person can record cash, so completing asks about it first.
 * `paid`: cash was received, so cancelling asks whether it was given back (spec 11.3).
 */
export function OrderActions({ tenantId, orderId, version, steps, askCash, paid }: {
  tenantId: string; orderId: string; version: number; steps: StepView[]; askCash: boolean; paid: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<StatusResult>({});
  const [asking, setAsking] = useState<OrderStatus | null>(null);
  const [completing, setCompleting] = useState(false);
  const [reason, setReason] = useState("");
  const [returned, setReturned] = useState<"yes" | "no" | null>(null);

  if (steps.length === 0) return null;

  const close = () => {
    setAsking(null);
    setCompleting(false);
    setReason("");
    setReturned(null);
  };

  const run = (to: OrderStatus, options: StatusOptions = {}, key: string = to) => {
    setBusy(key);
    start(async () => {
      const r = await changeStatusAction(tenantId, orderId, to, version, options);
      setResult(r);
      setBusy(null);
      if (r.ok || r.code === "VERSION_CONFLICT") {
        close();
        router.refresh();
      }
    });
  };

  const forwardClick = (to: OrderStatus) => {
    setResult({});
    if (to === "completed" && askCash) setCompleting(true);
    else run(to);
  };

  const submitReason = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!asking) return;
    const cash = asking === "cancelled" && paid;
    if (cash && !returned) {
      setResult({ error: "Choose whether the cash was given back.", fields: { cashReturned: "Choose one." } });
      return;
    }
    run(asking, { reason, ...(cash ? { cashReturned: returned === "yes" } : {}) });
  };

  const forward = steps.filter((s) => !s.needsReason);
  const stopping = steps.filter((s) => s.needsReason);
  const copy = asking ? REASON_COPY[asking] : undefined;
  const askReturned = asking === "cancelled" && paid;
  const dialogOpen = asking !== null || completing;

  return (
    <div className="space-y-3">
      {result.error && !dialogOpen && (
        <Alert tone={result.code === "VERSION_CONFLICT" ? "warning" : "danger"} role="alert">{result.error}</Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {forward.map((s) => (
          <Button key={s.to} size="lg" disabled={pending} onClick={() => forwardClick(s.to)}>
            {busy === s.to && <SpinnerIcon className="animate-spin" />}
            {STEP_LABEL[s.to]}
          </Button>
        ))}
        {stopping.map((s) => (
          <Button
            key={s.to}
            size="lg"
            variant="secondary"
            disabled={pending}
            onClick={() => {
              setResult({});
              setAsking(s.to);
            }}
          >
            {STEP_LABEL[s.to]}
          </Button>
        ))}
      </div>

      <Dialog
        open={completing}
        onClose={close}
        title="Cash hasn't been recorded"
        description="This order isn't marked as paid. Did the customer pay in cash?"
      >
        <div className="space-y-4">
          {result.error && <Alert tone="danger" role="alert">{result.error}</Alert>}
          <div className="flex flex-col gap-2">
            <Button block disabled={pending} onClick={() => run("completed", { cashReceived: true }, "paid")}>
              {busy === "paid" && <SpinnerIcon className="animate-spin" />}
              Cash received and complete
            </Button>
            <Button block variant="secondary" disabled={pending} onClick={() => run("completed", {}, "unpaid")}>
              {busy === "unpaid" && <SpinnerIcon className="animate-spin" />}
              Complete without payment
            </Button>
            <Button block variant="ghost" onClick={close}>Go back</Button>
          </div>
        </div>
      </Dialog>

      <Dialog open={asking !== null} onClose={close} title={copy?.title ?? ""} description={copy?.description}>
        <form onSubmit={submitReason} className="space-y-4">
          {result.error && !result.fields?.reason && !result.fields?.cashReturned && <Alert tone="danger" role="alert">{result.error}</Alert>}
          <TextAreaField
            label="Reason"
            name="reason"
            value={reason}
            maxLength={500}
            required
            onChange={(e) => setReason(e.target.value)}
            error={result.fields?.reason}
          />
          {askReturned && (
            <fieldset className="space-y-2" aria-describedby={result.fields?.cashReturned ? "cash-returned-error" : undefined}>
              <legend className="mb-2 text-sm font-medium text-ink">Cash was received for this order. Was it given back?</legend>
              <RadioField name="cashReturned" label="Yes, the cash was given back" checked={returned === "yes"} onChange={() => setReturned("yes")} />
              <RadioField
                name="cashReturned"
                label="Not yet"
                hint="The order will show that a refund is owed until a manager records it."
                checked={returned === "no"}
                onChange={() => setReturned("no")}
              />
              {result.fields?.cashReturned && <p id="cash-returned-error" className="text-sm text-danger">{result.fields.cashReturned}</p>}
            </fieldset>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={close}>Keep order</Button>
            <Button type="submit" variant="danger" disabled={pending}>
              {pending && <SpinnerIcon className="animate-spin" />}
              {copy?.confirm}
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

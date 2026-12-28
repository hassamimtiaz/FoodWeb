"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { STEP_LABEL, type OrderStatus } from "@repo/core/order-status";
import { Alert, Button, Dialog, SpinnerIcon, TextAreaField } from "@/components/ui";
import { changeStatusAction, type StatusResult } from "../actions";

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

/** The next steps this person may take. The server checks every one again. */
export function OrderActions({ tenantId, orderId, version, steps }: {
  tenantId: string; orderId: string; version: number; steps: StepView[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<OrderStatus | null>(null);
  const [result, setResult] = useState<StatusResult>({});
  const [asking, setAsking] = useState<OrderStatus | null>(null);
  const [reason, setReason] = useState("");

  if (steps.length === 0) return null;

  const run = (to: OrderStatus, why?: string) => {
    setBusy(to);
    start(async () => {
      const r = await changeStatusAction(tenantId, orderId, to, version, why);
      setResult(r);
      setBusy(null);
      if (r.ok || r.code === "VERSION_CONFLICT") {
        setAsking(null);
        setReason("");
        router.refresh();
      }
    });
  };

  const submitReason = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (asking) run(asking, reason);
  };

  const forward = steps.filter((s) => !s.needsReason);
  const stopping = steps.filter((s) => s.needsReason);
  const copy = asking ? REASON_COPY[asking] : undefined;

  return (
    <div className="space-y-3">
      {result.error && !asking && (
        <Alert tone={result.code === "VERSION_CONFLICT" ? "warning" : "danger"} role="alert">{result.error}</Alert>
      )}
      <div className="flex flex-wrap gap-2">
        {forward.map((s) => (
          <Button key={s.to} size="lg" disabled={pending} onClick={() => run(s.to)}>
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

      <Dialog open={asking !== null} onClose={() => setAsking(null)} title={copy?.title ?? ""} description={copy?.description}>
        <form onSubmit={submitReason} className="space-y-4">
          {result.error && !result.fields?.reason && <Alert tone="danger" role="alert">{result.error}</Alert>}
          <TextAreaField
            label="Reason"
            name="reason"
            value={reason}
            maxLength={500}
            required
            onChange={(e) => setReason(e.target.value)}
            error={result.fields?.reason}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setAsking(null)}>Keep order</Button>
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

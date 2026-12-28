"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Alert, Button, Dialog, SpinnerIcon, TextAreaField } from "@/components/ui";
import { recordCashAction, recordRefundAction, type StatusResult } from "../actions";

/** Buttons for recording cash received, and cash given back. The server checks both again. */
export function PaymentButtons({ tenantId, orderId, canRecordCash, canRecordRefund, totalLabel }: {
  tenantId: string; orderId: string; canRecordCash: boolean; canRecordRefund: boolean; totalLabel: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<StatusResult>({});
  const [refunding, setRefunding] = useState(false);
  const [reason, setReason] = useState("");

  if (!canRecordCash && !canRecordRefund) return null;

  const done = (r: StatusResult) => {
    setResult(r);
    if (r.ok) {
      setRefunding(false);
      setReason("");
      router.refresh();
    }
  };
  const record = () => start(async () => done(await recordCashAction(tenantId, orderId)));
  const refund = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    start(async () => done(await recordRefundAction(tenantId, orderId, reason)));
  };

  return (
    <div className="space-y-3">
      {result.error && !refunding && <Alert tone="danger" role="alert">{result.error}</Alert>}
      {canRecordCash && (
        <Button block onClick={record} disabled={pending}>
          {pending && <SpinnerIcon className="animate-spin" />}
          Mark cash received · {totalLabel}
        </Button>
      )}
      {canRecordRefund && (
        <Button block variant="secondary" onClick={() => { setResult({}); setRefunding(true); }} disabled={pending}>
          Record cash returned
        </Button>
      )}
      <Dialog
        open={refunding}
        onClose={() => setRefunding(false)}
        title="Record cash returned?"
        description={`Records that the customer got ${totalLabel} back. This can't be undone.`}
      >
        <form onSubmit={refund} className="space-y-4">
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
            <Button type="button" variant="ghost" onClick={() => setRefunding(false)}>Go back</Button>
            <Button type="submit" disabled={pending}>
              {pending && <SpinnerIcon className="animate-spin" />}
              Record cash returned
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { DeliveryProblem } from "@repo/core";
import { Alert, Badge, Button, Card, CardHeader, SpinnerIcon } from "@/components/ui";
import { retryDeliveryAction } from "../actions";

/** `at` is already formatted in the business's time zone. */
export type ProblemView = Omit<DeliveryProblem, "at"> & { at: string };

const TEMPLATE: Record<string, string> = {
  staff_new_order: "New order alert",
  order_placed: "Order received",
  order_accepted: "Order accepted",
  order_ready: "Ready for pickup",
  order_out_for_delivery: "On its way",
  order_rejected: "Order turned down",
  order_cancelled: "Order cancelled",
};

/** Emails given up on in the last 7 days, each with a Retry button. */
export function DeliveryProblems({ tenantId, problems }: { tenantId: string; problems: ProblemView[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retried, setRetried] = useState(false);
  const [, startTransition] = useTransition();

  function retry(id: string) {
    setBusy(id);
    setError(null);
    startTransition(async () => {
      const r = await retryDeliveryAction(tenantId, id);
      setBusy(null);
      if (r.error) return setError(r.error);
      setRetried(true);
      router.refresh();
    });
  }

  return (
    <Card>
      <CardHeader title="Delivery problems" description="Emails that couldn't be sent in the last 7 days." />
      <div className="p-5">
        {error && <Alert tone="danger" role="alert" className="mb-4">{error}</Alert>}
        {retried && !error && <Alert tone="success" role="status" className="mb-4">Sending again. It leaves this list once it&apos;s sent.</Alert>}
        {problems.length === 0 ? (
          <p className="text-sm text-ink-muted">No problems. Every email has gone out or is on its way.</p>
        ) : (
          <ul className="divide-y divide-line" aria-label="Emails that failed">
            {problems.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                    {TEMPLATE[p.template] ?? "Email"}
                    <Badge tone={p.recipient === "staff" ? "neutral" : "accent"}>{p.recipient === "staff" ? "Staff" : "Customer"}</Badge>
                  </p>
                  <p className="text-sm text-ink-muted">
                    {p.orderId && p.orderNumber !== null
                      ? <Link href={`/t/${tenantId}/orders/${p.orderId}`} className="underline underline-offset-2 hover:text-ink">Order #{p.orderNumber}</Link>
                      : "Order"}
                    {" · "}{p.maskedAddress}{" · "}{p.at}
                  </p>
                  {p.error && <p className="text-xs text-ink-faint">{p.error}</p>}
                </div>
                <Button variant="secondary" size="sm" disabled={busy !== null} onClick={() => retry(p.id)}
                  aria-label={`Retry ${TEMPLATE[p.template] ?? "email"} for order ${p.orderNumber ?? ""} to ${p.maskedAddress}`}>
                  {busy === p.id && <SpinnerIcon />} Retry
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

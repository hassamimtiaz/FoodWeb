"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, RetryIcon, SpinnerIcon } from "@/components/ui";
import { retryProvisioningAction } from "../actions";

export function RetryButton({ jobId }: { jobId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  return (
    <div className="flex flex-col items-end gap-2">
      <Button
        variant="secondary"
        size="sm"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await retryProvisioningAction(jobId);
            setError(result.error);
            router.refresh();
          })
        }
      >
        {pending ? <SpinnerIcon /> : <RetryIcon />}
        {pending ? "Retrying…" : "Retry setup"}
      </Button>
      {error && <p role="alert" className="text-xs font-medium text-danger">{error}</p>}
    </div>
  );
}

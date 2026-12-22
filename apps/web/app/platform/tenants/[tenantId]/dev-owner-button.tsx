"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, SpinnerIcon, UsersIcon } from "@/components/ui";
import { createDevOwnerAction } from "../actions";

/** LOCAL ONLY (DEV_INSTANT_OWNER): creates the owner's login with the dev password. */
export function DevOwnerButton({ tenantId }: { tenantId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  return (
    <div className="mt-3 space-y-2">
      <Button
        size="sm"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await createDevOwnerAction(tenantId);
            setError(result.error);
            router.refresh();
          })
        }
      >
        {pending ? <SpinnerIcon /> : <UsersIcon />}
        {pending ? "Creating…" : "Create owner login"}
      </Button>
      {error && <p role="alert" className="text-xs font-medium text-danger">{error}</p>}
    </div>
  );
}

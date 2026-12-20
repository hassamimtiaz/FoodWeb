"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, SignOutIcon, SpinnerIcon, cn } from "@/components/ui";
import { signOut } from "./login/actions";

/**
 * `compact` shows only the icon; `collapse` does so on small screens only. The accessible
 * name stays "Sign out" either way.
 */
export function SignOutButton({ compact, collapse, className }: { compact?: boolean; collapse?: boolean; className?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      aria-label={compact ? "Sign out" : undefined}
      title={compact ? "Sign out" : undefined}
      className={cn(compact && "w-8 px-0", collapse && "max-sm:w-8 max-sm:px-0", className)}
      onClick={() =>
        startTransition(async () => {
          const { redirectTo } = await signOut();
          // Client navigation goes through proxy.ts; refresh drops pages cached while signed in.
          router.replace(redirectTo);
          router.refresh();
        })
      }
    >
      {pending ? <SpinnerIcon /> : <SignOutIcon />}
      {!compact && <span className={cn(collapse && "max-sm:sr-only")}>Sign out</span>}
    </Button>
  );
}

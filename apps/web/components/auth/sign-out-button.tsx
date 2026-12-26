"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button, SignOutIcon, SpinnerIcon, cn } from "@/components/ui";
import type { ButtonVariant } from "@/components/ui/button";
import { signOut } from "@/lib/auth/actions";

/**
 * `compact` shows only the icon; `collapse` does so on small screens only. The accessible
 * name stays "Sign out" either way.
 */
export function SignOutButton({
  compact,
  collapse,
  variant = "ghost",
  className,
  next,
}: {
  /** Return here after signing in again. */
  next?: string;
  compact?: boolean;
  collapse?: boolean;
  variant?: ButtonVariant;
  className?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      variant={variant}
      size="sm"
      disabled={pending}
      aria-label={compact ? "Sign out" : undefined}
      title={compact ? "Sign out" : undefined}
      className={cn(compact && "w-8 px-0", collapse && "max-sm:w-8 max-sm:px-0", className)}
      onClick={() =>
        startTransition(async () => {
          const { redirectTo } = await signOut(next);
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

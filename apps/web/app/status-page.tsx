import type { ComponentType, ReactNode } from "react";
import { Card, EmptyState } from "@/components/ui";

/** Shared frame for 404 and 403 pages. Neutral: it also shows on storefront hosts. */
export function StatusPage({ code, icon, title, action, children }: {
  code: string;
  action?: ReactNode;
  icon: ComponentType<{ className?: string }>;
  title: string;
  children: ReactNode;
}) {
  return (
    <main className="grid flex-1 place-items-center px-4 py-24">
      <Card className="w-full max-w-md">
        <EmptyState as="h1" icon={icon} title={title} action={action}>
          <p className="mb-2 font-mono text-xs tracking-widest text-ink-faint">ERROR {code}</p>
          {children}
        </EmptyState>
      </Card>
    </main>
  );
}

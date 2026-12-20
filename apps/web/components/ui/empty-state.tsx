import type { ComponentType, ReactNode } from "react";
import { cn } from "./cn";

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className,
  as: Heading = "h2",
}: {
  icon: ComponentType<{ className?: string }>;
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Use "h1" when the empty state is the whole page. */
  as?: "h1" | "h2" | "h3";
}) {
  return (
    <div className={cn("flex flex-col items-center px-6 py-14 text-center", className)}>
      <span className="grid size-12 place-items-center rounded-card bg-accent-soft text-accent-soft-fg">
        <Icon className="size-5" />
      </span>
      <Heading className="mt-4 text-base font-semibold text-ink">{title}</Heading>
      {children && <div className="mt-1.5 max-w-sm text-sm text-ink-muted">{children}</div>}
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

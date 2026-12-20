import type { ReactNode } from "react";
import type { Tone } from "./badge";
import { cardStyles } from "./card";
import { cn } from "./cn";

const DOT: Record<Tone, string> = {
  neutral: "bg-ink-faint",
  accent: "bg-accent",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

/** One number with a label, for summary rows. */
export function StatCard({ label, value, tone = "neutral" }: { label: ReactNode; value: ReactNode; tone?: Tone }) {
  return (
    <div className={cn(cardStyles, "px-4 py-3.5 sm:px-5 sm:py-4")}>
      <p className="flex items-center gap-2 text-sm text-ink-muted">
        <span aria-hidden="true" className={cn("size-2 rounded-full", DOT[tone])} />
        {label}
      </p>
      <p className="mt-1.5 text-2xl font-semibold tracking-tight tabular-nums text-ink">{value}</p>
    </div>
  );
}

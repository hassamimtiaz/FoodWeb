import type { InputHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export const inputStyles = cn(
  "h-10 w-full rounded-control border border-line-strong bg-surface px-3 text-sm text-ink shadow-card",
  "placeholder:text-ink-faint transition-[border-color,box-shadow]",
  "hover:border-ink-faint focus-visible:border-accent focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/20",
  "aria-invalid:border-danger aria-invalid:focus-visible:ring-danger/20",
  "disabled:cursor-not-allowed disabled:opacity-60",
);

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  hint?: ReactNode;
  /** Shown beside the label, e.g. a "Forgot password?" link. */
  aside?: ReactNode;
};

/** Labelled text input. The label wraps the input, so it needs no id. */
export function Field({ label, hint, aside, className, ...input }: FieldProps) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-medium text-ink">
        {label}
        {aside}
      </span>
      <input className={inputStyles} {...input} />
      {hint && <span className="mt-1.5 block text-xs text-ink-faint">{hint}</span>}
    </label>
  );
}

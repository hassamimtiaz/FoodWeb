import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cn } from "./cn";

const controlBase = cn(
  "h-10 w-full rounded-control border border-line-strong bg-surface px-3 text-sm text-ink shadow-card",
  "transition-[border-color,box-shadow] hover:border-ink-faint",
  "disabled:cursor-not-allowed disabled:opacity-60",
);
const focusRing = "focus-visible:border-accent focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/20";
const invalid = "aria-invalid:border-danger aria-invalid:focus-visible:ring-danger/20";

export const inputStyles = cn(controlBase, focusRing, invalid, "placeholder:text-ink-faint");
export const selectStyles = cn(controlBase, focusRing, invalid, "appearance-none bg-no-repeat pr-9");

type Common = {
  label: string;
  hint?: ReactNode;
  /** Message shown under the control; also marks it invalid for assistive tech. */
  error?: string;
  /** Shown beside the label, e.g. a "Forgot password?" link. */
  aside?: ReactNode;
  className?: string;
};

function Frame({ label, hint, error, aside, className, children }: Common & { children: ReactNode }) {
  return (
    <label className={cn("block", className)}>
      <span className="mb-1.5 flex items-baseline justify-between gap-2 text-sm font-medium text-ink">
        {label}
        {aside}
      </span>
      {children}
      {error ? (
        <span className="mt-1.5 block text-xs font-medium text-danger">{error}</span>
      ) : (
        hint && <span className="mt-1.5 block text-xs text-ink-faint">{hint}</span>
      )}
    </label>
  );
}

/**
 * Labelled text input. The label wraps the control, so it needs no id. `suffix` shows
 * fixed text after the value inside the same box (e.g. ".example.com").
 */
export function Field({
  label, hint, error, aside, className, suffix, ...input
}: Common & InputHTMLAttributes<HTMLInputElement> & { suffix?: ReactNode }) {
  const invalidProps = error ? { "aria-invalid": true as const } : {};
  return (
    <Frame label={label} hint={hint} error={error} aside={aside} className={className}>
      {suffix ? (
        <span
          className={cn(
            "flex h-10 items-center rounded-control border border-line-strong bg-surface shadow-card transition-[border-color,box-shadow]",
            "hover:border-ink-faint focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/20",
            error && "border-danger focus-within:ring-danger/20",
          )}
        >
          <input
            className="h-full min-w-0 flex-1 rounded-l-control bg-transparent px-3 text-sm text-ink outline-none placeholder:text-ink-faint focus-visible:outline-none"
            {...invalidProps}
            {...input}
          />
          <span className="shrink-0 pr-3 text-sm text-ink-faint">{suffix}</span>
        </span>
      ) : (
        <input className={inputStyles} {...invalidProps} {...input} />
      )}
    </Frame>
  );
}

/** Labelled native select: keyboard, screen-reader and mobile pickers work as expected. */
export function SelectField({
  label, hint, error, aside, className, children, ...select
}: Common & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <Frame label={label} hint={hint} error={error} aside={aside} className={className}>
      <span className="relative block">
        <select className={selectStyles} {...(error ? { "aria-invalid": true as const } : {})} {...select}>
          {children}
        </select>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m7 10 5 5 5-5" />
        </svg>
      </span>
    </Frame>
  );
}

/** Labelled multi-line text input. */
export function TextAreaField({
  label, hint, error, aside, className, ...textarea
}: Common & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <Frame label={label} hint={hint} error={error} aside={aside} className={className}>
      <textarea
        className={cn(inputStyles, "h-auto min-h-20 resize-y py-2 leading-relaxed")}
        rows={3}
        {...(error ? { "aria-invalid": true as const } : {})}
        {...textarea}
      />
    </Frame>
  );
}

/**
 * Labelled checkbox with an optional hint under the label. Native input, so keyboard,
 * forms and screen readers work without extra code.
 */
export function CheckboxField({
  label, hint, className, ...input
}: { label: string; hint?: ReactNode; className?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3", className)}>
      <input
        type="checkbox"
        className={cn(
          "mt-0.5 size-4 shrink-0 cursor-pointer rounded border-line-strong accent-accent",
          "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/20",
          "disabled:cursor-not-allowed disabled:opacity-60",
        )}
        {...input}
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink">{label}</span>
        {hint && <span className="mt-0.5 block text-xs text-ink-faint">{hint}</span>}
      </span>
    </label>
  );
}

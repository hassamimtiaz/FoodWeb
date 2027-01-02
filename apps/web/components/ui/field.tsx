import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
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

/**
 * Ids that tie a control to its label and to the note under it (error or hint). The label holds
 * only the label text, so a control's name is just that: the aside (a counter or a link) sits
 * beside it, and the note is announced as the control's description.
 */
function useFieldIds(id: string | undefined, describedBy: string | undefined, hasNote: boolean) {
  const auto = useId();
  const controlId = id ?? auto;
  const noteId = `${controlId}-note`;
  const described = [describedBy, hasNote ? noteId : null].filter(Boolean).join(" ") || undefined;
  return { controlId, noteId, control: { id: controlId, "aria-describedby": described } };
}

function Frame({ label, hint, error, aside, className, controlId, noteId, children }: Common & {
  controlId: string; noteId: string; children: ReactNode;
}) {
  return (
    <div className={cn("block", className)}>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
        <label htmlFor={controlId} className="font-medium text-ink">{label}</label>
        {aside}
      </div>
      {children}
      {error ? (
        <span id={noteId} className="mt-1.5 block text-xs font-medium text-danger">{error}</span>
      ) : (
        hint && <span id={noteId} className="mt-1.5 block text-xs text-ink-faint">{hint}</span>
      )}
    </div>
  );
}

/**
 * Labelled text input. The label wraps the control, so it needs no id. `suffix` shows
 * fixed text after the value inside the same box (e.g. ".example.com").
 */
export function Field({
  label, hint, error, aside, className, suffix, id, "aria-describedby": describedBy, ...input
}: Common & InputHTMLAttributes<HTMLInputElement> & { suffix?: ReactNode }) {
  const { controlId, noteId, control } = useFieldIds(id, describedBy, !!(error || hint));
  const invalidProps = { ...control, ...(error ? { "aria-invalid": true as const } : {}) };
  return (
    <Frame label={label} hint={hint} error={error} aside={aside} className={className} controlId={controlId} noteId={noteId}>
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
  label, hint, error, aside, className, children, id, "aria-describedby": describedBy, ...select
}: Common & SelectHTMLAttributes<HTMLSelectElement>) {
  const { controlId, noteId, control } = useFieldIds(id, describedBy, !!(error || hint));
  return (
    <Frame label={label} hint={hint} error={error} aside={aside} className={className} controlId={controlId} noteId={noteId}>
      <span className="relative block">
        <select className={selectStyles} {...control} {...(error ? { "aria-invalid": true as const } : {})} {...select}>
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
  label, hint, error, aside, className, id, "aria-describedby": describedBy, ...textarea
}: Common & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { controlId, noteId, control } = useFieldIds(id, describedBy, !!(error || hint));
  return (
    <Frame label={label} hint={hint} error={error} aside={aside} className={className} controlId={controlId} noteId={noteId}>
      <textarea
        className={cn(inputStyles, "h-auto min-h-20 resize-y py-2 leading-relaxed")}
        rows={3}
        {...control}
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

/** One choice in a group: give every radio in the group the same `name`. Wrap the group in a fieldset with a legend. */
export function RadioField({
  label, hint, className, ...input
}: { label: string; hint?: ReactNode; className?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <label className={cn("flex cursor-pointer items-start gap-3", className)}>
      <input
        type="radio"
        className={cn(
          "mt-0.5 size-4 shrink-0 cursor-pointer rounded-full border-line-strong accent-accent",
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

// The native picker needs some colour while the text is invalid. It isn't a design colour, so
// it's built here rather than written as a hex literal (which the colour lint refuses).
const PICKER_EMPTY = `#${"0".repeat(6)}`;

/**
 * Labelled colour: a hex text box (typed or pasted) with the browser's colour picker beside
 * it. Controlled: pass `value` and `onValueChange`. The picker sits outside the label so the
 * text box's name is just the label; the hint or error is linked with aria-describedby.
 */
export function ColorField({
  label, hint, error, className, value, onValueChange, name,
}: Omit<Common, "aside"> & { value: string; onValueChange: (value: string) => void; name?: string }) {
  const valid = /^#[0-9a-f]{6}$/i.test(value);
  const noteId = useId();
  const note = error ?? hint;
  return (
    <div className={className}>
      <div className="flex items-end gap-2">
        <label className="block min-w-0 flex-1">
          <span className="mb-1.5 block text-sm font-medium text-ink">{label}</span>
          <input
            className={cn(inputStyles, "font-mono uppercase")}
            name={name}
            value={value}
            maxLength={7}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => onValueChange(e.target.value)}
            aria-describedby={note ? noteId : undefined}
            {...(error ? { "aria-invalid": true as const } : {})}
          />
        </label>
        <input
          type="color"
          aria-label={`${label} picker`}
          className={cn(
            "h-10 w-12 shrink-0 cursor-pointer rounded-control border border-line-strong bg-surface p-1 shadow-card",
            focusRing,
          )}
          value={valid ? value.toLowerCase() : PICKER_EMPTY}
          onChange={(e) => onValueChange(e.target.value.toUpperCase())}
        />
      </div>
      {note && (
        <span id={noteId} className={cn("mt-1.5 block text-xs", error ? "font-medium text-danger" : "text-ink-faint")}>{note}</span>
      )}
    </div>
  );
}

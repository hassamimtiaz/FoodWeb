import { cn } from "@/components/ui";

/** The default unless `className` already sets that kind of class (cn doesn't merge conflicts). */
const unless = (className: string | undefined, pattern: RegExp, fallback: string) =>
  className && pattern.test(className) ? null : fallback;

/**
 * Brand-coloured button classes for storefronts. Storefronts only get the brand tokens
 * (canvas, surface, ink, accent, panel, line), so nothing here uses the portals' muted or
 * hover tokens, which follow the visitor's dark mode rather than the brand. Alignment,
 * padding and corners can be replaced through `className`.
 */
export const brandButton = (kind: "primary" | "secondary" | "ghost" | "onPanel" = "primary", className?: string) => cn(
  "inline-flex items-center gap-2 text-sm font-semibold transition",
  unless(className, /(^|\s)justify-/, "justify-center"),
  unless(className, /(^|\s)(p|px)-/, "px-4"),
  unless(className, /(^|\s)(p|py)-/, "py-2.5"),
  unless(className, /(^|\s)rounded-/, "rounded-(--brand-radius)"),
  "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/30 disabled:cursor-not-allowed disabled:opacity-50",
  kind === "primary" && "bg-accent text-accent-fg shadow-sm hover:bg-accent-hover active:scale-[0.98]",
  kind === "secondary" && "border border-line-strong bg-surface text-ink hover:bg-subtle",
  kind === "ghost" && "text-ink hover:bg-subtle",
  // On the brand's dark bar (header, hero): a see-through button in the bar's text colour.
  kind === "onPanel" && "bg-panel-fg/10 text-panel-fg hover:bg-panel-fg/20",
  className,
);

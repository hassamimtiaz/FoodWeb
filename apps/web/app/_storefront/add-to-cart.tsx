"use client";

import { useState, useSyncExternalStore, type CSSProperties } from "react";
import type { PublicItem } from "@repo/core";
import { describeSelectionRule } from "@repo/core/menu-rules";
import { formatMoney } from "@repo/core/money";
import { Dialog, cn } from "@/components/ui";
import { addToCart } from "./cart";

const corner: CSSProperties = { borderRadius: "var(--brand-radius)" };

/**
 * Brand-coloured button classes for storefronts. Storefronts only get the brand tokens
 * (canvas, surface, ink, accent, panel, line), so nothing here uses the portals' muted or
 * hover tokens, which follow the visitor's dark mode rather than the brand.
 */
export const brandButton = (kind: "primary" | "secondary" = "primary", className?: string) => cn(
  "inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold transition-opacity",
  "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/30 disabled:cursor-not-allowed disabled:opacity-50",
  kind === "primary" ? "bg-accent text-accent-fg hover:opacity-90" : "border border-line bg-surface text-ink hover:opacity-80",
  className,
);

/** "Add" on an item card, and the dialog where the customer picks size, options and quantity. */
const noSubscribe = () => () => {};

export function AddToCart({ item, currency, maxQuantity }: { item: PublicItem; currency: string; maxQuantity: number }) {
  const [open, setOpen] = useState(false);
  // Disabled until the page's scripts run: a click before that would do nothing.
  const ready = useSyncExternalStore(noSubscribe, () => true, () => false);
  return (
    <>
      <button type="button" className={brandButton("primary", "px-3 py-1.5")} style={corner} onClick={() => setOpen(true)} aria-label={`Add ${item.name}`} disabled={!ready}>
        Add
      </button>
      {open && <ItemDialog item={item} currency={currency} maxQuantity={maxQuantity} onClose={() => setOpen(false)} />}
    </>
  );
}

function ItemDialog({ item, currency, maxQuantity, onClose }: { item: PublicItem; currency: string; maxQuantity: number; onClose: () => void }) {
  const [sizeId, setSizeId] = useState<string | null>(item.sizes[0]?.id ?? null);
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [quantity, setQuantity] = useState(1);
  const [tried, setTried] = useState(false);

  const size = item.sizes.find((s) => s.id === sizeId) ?? null;
  const optionIds = item.optionGroups.flatMap((g) => chosen[g.id] ?? []);
  const options = item.optionGroups.flatMap((g) => g.options.filter((o) => (chosen[g.id] ?? []).includes(o.id)));
  const unit = (size ? size.priceMinor : item.priceMinor) + options.reduce((n, o) => n + o.priceDeltaMinor, 0);
  const missing = item.optionGroups.filter((g) => (chosen[g.id] ?? []).length < g.minSelections);

  const toggle = (groupId: string, optionId: string, single: boolean) =>
    setChosen((c) => {
      const now = c[groupId] ?? [];
      if (single) return { ...c, [groupId]: [optionId] };
      return { ...c, [groupId]: now.includes(optionId) ? now.filter((id) => id !== optionId) : [...now, optionId] };
    });

  const submit = () => {
    setTried(true);
    if (missing.length > 0) return;
    addToCart({
      itemId: item.id, variantId: size?.id ?? null, optionIds, quantity, name: item.name,
      detail: [size?.name, ...options.map((o) => o.name)].filter(Boolean).join(" · "), unitPriceMinor: unit,
    }, maxQuantity);
    onClose();
  };

  return (
    <Dialog open onClose={onClose} title={item.name} className="max-w-lg">
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="space-y-5" aria-label={`Choose options for ${item.name}`}>
        {item.description && <p className="text-sm">{item.description}</p>}

        {item.sizes.length > 0 && (
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Size</legend>
            <div className="space-y-1.5">
              {item.sizes.map((s) => (
                <label key={s.id} className="flex cursor-pointer items-center justify-between gap-3 border border-line px-3 py-2 text-sm" style={corner}>
                  <span className="flex items-center gap-2">
                    <input type="radio" name="size" value={s.id} checked={sizeId === s.id} onChange={() => setSizeId(s.id)} className="accent-accent" />
                    {s.name}
                  </span>
                  <span className="tabular-nums">{formatMoney(s.priceMinor, currency)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {item.optionGroups.map((g) => {
          const single = g.maxSelections === 1;
          const picked = chosen[g.id] ?? [];
          const error = tried && picked.length < g.minSelections;
          return (
            <fieldset key={g.id} aria-describedby={error ? `${g.id}-error` : undefined}>
              <legend className="mb-2 text-sm font-semibold">
                {g.name} <span className="font-normal opacity-75">({describeSelectionRule(g.minSelections, g.maxSelections).toLowerCase()})</span>
              </legend>
              <div className="space-y-1.5">
                {g.options.map((o) => {
                  const on = picked.includes(o.id);
                  const full = !single && !on && picked.length >= g.maxSelections;
                  return (
                    <label key={o.id} className={cn("flex items-center justify-between gap-3 border border-line px-3 py-2 text-sm", full ? "opacity-50" : "cursor-pointer")} style={corner}>
                      <span className="flex items-center gap-2">
                        <input
                          type={single ? "radio" : "checkbox"}
                          name={`group-${g.id}`}
                          checked={on}
                          disabled={full}
                          onChange={() => toggle(g.id, o.id, single)}
                          className="accent-accent"
                        />
                        {o.name}
                      </span>
                      {o.priceDeltaMinor > 0 && <span className="tabular-nums">+{formatMoney(o.priceDeltaMinor, currency)}</span>}
                    </label>
                  );
                })}
              </div>
              {error && (
                <p id={`${g.id}-error`} role="alert" className="mt-1.5 text-sm font-semibold">
                  {g.minSelections === 1 ? `Choose ${g.name}.` : `Choose at least ${g.minSelections}.`}
                </p>
              )}
            </fieldset>
          );
        })}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <div className="flex items-center gap-2" role="group" aria-label="Quantity">
            <button type="button" className={brandButton("secondary", "size-9 px-0 py-0")} style={corner} onClick={() => setQuantity((q) => Math.max(1, q - 1))} disabled={quantity <= 1} aria-label="Fewer">−</button>
            <span className="w-8 text-center font-semibold tabular-nums" aria-live="polite">{quantity}</span>
            <button type="button" className={brandButton("secondary", "size-9 px-0 py-0")} style={corner} onClick={() => setQuantity((q) => Math.min(maxQuantity, q + 1))} disabled={quantity >= maxQuantity} aria-label="More">+</button>
          </div>
          <button type="submit" className={brandButton()} style={corner}>
            Add to cart · {formatMoney(unit * quantity, currency)}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

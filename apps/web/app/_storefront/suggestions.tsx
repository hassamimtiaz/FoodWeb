"use client";

import type { PublicItem } from "@repo/core";
import { quickAddable } from "@repo/core/menu-rules";
import { formatMoney } from "@repo/core/money";
import { PlusIcon, cn } from "@/components/ui";
import { addToCart, useCart } from "./cart";

export const MAX_SUGGESTIONS = 4;

/**
 * "Complete your order" (ADR-025): items from the category the owner picked, with nothing to
 * choose, that aren't in the cart yet. One tap adds one. Hidden when the cart is empty or
 * nothing is left to suggest.
 */
export function Suggestions({ items, images, currency, maxQuantity, title, className }: {
  items: PublicItem[];
  images: Record<string, string>;
  currency: string;
  maxQuantity: number;
  /** The suggested category's name, e.g. "Drinks". */
  title: string;
  className?: string;
}) {
  const cart = useCart();
  const inCart = new Set(cart.lines.map((l) => l.itemId));
  const shown = items.filter((i) => i.available && quickAddable(i) && !inCart.has(i.id)).slice(0, MAX_SUGGESTIONS);
  if (cart.lines.length === 0 || shown.length === 0) return null;
  return (
    <section aria-label="Suggestions" className={className}>
      <h3 className="text-sm font-bold">Complete your order</h3>
      <p className="text-xs opacity-70">{title}</p>
      <ul className="mt-3 grid gap-2">
        {shown.map((i) => {
          const url = i.imageAssetId ? images[i.imageAssetId] : undefined;
          return (
            <li key={i.id} className="flex items-center gap-3 rounded-(--brand-radius) border border-line p-2">
              <span className={cn("grid size-11 shrink-0 place-items-center overflow-hidden rounded-(--brand-radius) bg-accent/10", !url && "text-sm font-extrabold text-ink/50")}>
                {url ? (
                  // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link
                  <img src={url} alt="" loading="lazy" className="size-full object-cover" />
                ) : (
                  <span aria-hidden="true">{i.name.trim().charAt(0).toUpperCase()}</span>
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{i.name}</span>
                <span className="block text-xs tabular-nums opacity-75">{formatMoney(i.priceMinor, currency)}</span>
              </span>
              <button
                type="button"
                aria-label={`Add ${i.name}`}
                onClick={() => addToCart({ itemId: i.id, variantId: null, optionIds: [], quantity: 1, name: i.name, detail: "", unitPriceMinor: i.priceMinor }, maxQuantity)}
                className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-accent-fg transition hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/30"
              >
                <PlusIcon className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

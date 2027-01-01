"use client";

import Link from "next/link";
import { formatMoney } from "@repo/core/money";
import { BagIcon, MinusIcon, PlusIcon, cn } from "@/components/ui";
import { brandButton } from "./brand-button";
import type { PublicItem } from "@repo/core";
import { removeLine, setQuantity, useCart, useLastOrder, type Cart } from "./cart";
import { Suggestions } from "./suggestions";

const totals = (cart: Cart) => ({
  count: cart.lines.reduce((n, l) => n + l.quantity, 0),
  total: cart.lines.reduce((n, l) => n + l.unitPriceMinor * l.quantity, 0),
});
const items = (n: number) => `${n} ${n === 1 ? "item" : "items"}`;

/** Cart button in the header, with the number of items. */
export function CartButton() {
  const { count } = totals(useCart());
  return (
    <Link
      href="/checkout"
      aria-label={count > 0 ? `Cart, ${items(count)}` : "Cart, empty"}
      className="relative grid size-10 place-items-center rounded-full bg-panel-fg/10 text-panel-fg transition hover:bg-panel-fg/20"
    >
      <BagIcon className="size-5" />
      {count > 0 && (
        <span className="absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-accent px-1 text-xs font-bold text-accent-fg tabular-nums ring-2 ring-panel">
          {count}
        </span>
      )}
    </Link>
  );
}

/** Link to the customer's last order on this device, if any. */
export function LastOrderLink({ className }: { className?: string }) {
  const last = useLastOrder();
  if (!last) return null;
  return (
    <Link href="/order" className={cn("text-sm font-semibold underline-offset-4 hover:underline", className)}>
      Your order #{last.orderNumber}
    </Link>
  );
}

/** The cart beside the menu on wide screens: lines with quantities, subtotal and checkout. */
export function CartPanel({ currency, maxQuantity, suggestions }: {
  currency: string;
  maxQuantity: number;
  /** "Complete your order" items (ADR-025), or null for none. */
  suggestions: { title: string; items: PublicItem[]; images: Record<string, string> } | null;
}) {
  const cart = useCart();
  const { count, total } = totals(cart);
  return (
    <section aria-label="Your cart" className="overflow-hidden rounded-[calc(var(--brand-radius)+4px)] border border-line bg-surface shadow-sm">
      <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
        <h2 className="text-lg font-bold">Your order</h2>
        {count > 0 && <span className="text-sm opacity-75">{items(count)}</span>}
      </div>
      {count === 0 ? (
        <div className="px-5 py-10 text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-subtle"><BagIcon className="size-6" /></span>
          <p className="mt-3 font-semibold">Your cart is empty</p>
          <p className="mt-1 text-sm opacity-75">Add something from the menu to get started.</p>
        </div>
      ) : (
        <>
          <ul className="max-h-[50vh] divide-y divide-line overflow-y-auto">
            {cart.lines.map((l) => (
              <li key={l.key} className="flex items-start gap-3 px-5 py-3" aria-label={l.name}>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold">{l.name}</p>
                  {l.detail && <p className="text-xs opacity-75">{l.detail}</p>}
                  <p className="mt-1 text-sm font-semibold tabular-nums">{formatMoney(l.unitPriceMinor * l.quantity, currency)}</p>
                </div>
                <div className="flex items-center gap-0.5 rounded-full border border-line p-0.5" role="group" aria-label={`Quantity of ${l.name}`}>
                  <button type="button" className="grid size-7 place-items-center rounded-full hover:bg-subtle" aria-label={l.quantity > 1 ? `Fewer ${l.name}` : `Remove ${l.name}`}
                    onClick={() => (l.quantity > 1 ? setQuantity(l.key, l.quantity - 1) : removeLine(l.key))}>
                    <MinusIcon className="size-3.5" />
                  </button>
                  <span className="w-5 text-center text-sm font-bold tabular-nums">{l.quantity}</span>
                  <button type="button" className="grid size-7 place-items-center rounded-full hover:bg-subtle disabled:opacity-40" aria-label={`More ${l.name}`}
                    disabled={l.quantity >= maxQuantity} onClick={() => setQuantity(l.key, l.quantity + 1)}>
                    <PlusIcon className="size-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {suggestions && (
            <Suggestions {...suggestions} currency={currency} maxQuantity={maxQuantity} className="border-t border-line px-5 py-4" />
          )}
          <div className="space-y-3 border-t border-line px-5 py-4">
            <div className="flex justify-between text-sm">
              <span>Subtotal</span>
              <span className="font-bold tabular-nums">{formatMoney(total, currency)}</span>
            </div>
            <p className="text-xs opacity-75">Delivery fee and final total are shown at checkout.</p>
            <Link href="/checkout" aria-label={`Checkout · ${items(count)} · ${formatMoney(total, currency)}`} className={brandButton("primary", "w-full justify-between py-3 text-base")}>
              <span>Checkout</span>
              <span className="tabular-nums">{formatMoney(total, currency)}</span>
            </Link>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * The cart bar at the bottom of phones and tablets (hidden where the cart panel shows). It
 * also announces cart changes to screen readers on every screen size.
 */
export function CartBar({ currency }: { currency: string }) {
  const cart = useCart();
  const { count, total } = totals(cart);
  return (
    <>
      <p className="sr-only" role="status" aria-live="polite">{count > 0 ? `Cart: ${items(count)}` : ""}</p>
      {count > 0 && (
        <div className="sticky bottom-0 z-30 px-3 pb-3 lg:hidden">
          <Link
            href="/checkout"
            aria-label={`View cart · ${items(count)} · ${formatMoney(total, currency)}`}
            className={brandButton("primary", "w-full justify-between rounded-[calc(var(--brand-radius)+4px)] px-5 py-3.5 text-base shadow-lg")}
          >
            <span className="flex items-center gap-2">
              <span className="grid min-w-6 place-items-center rounded-full bg-accent-fg/20 px-1.5 text-sm tabular-nums">{count}</span>
              View cart
            </span>
            <span className="tabular-nums">{formatMoney(total, currency)}</span>
          </Link>
        </div>
      )}
    </>
  );
}

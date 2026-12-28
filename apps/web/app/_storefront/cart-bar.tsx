"use client";

import Link from "next/link";
import { formatMoney } from "@repo/core/money";
import { useCart, useLastOrder } from "./cart";
import { brandButton } from "./add-to-cart";

/** Bottom bar on the storefront: the cart's size and estimated total, and the last order. */
export function CartBar({ currency }: { currency: string }) {
  const cart = useCart();
  const last = useLastOrder();
  const count = cart.lines.reduce((n, l) => n + l.quantity, 0);
  const total = cart.lines.reduce((n, l) => n + l.unitPriceMinor * l.quantity, 0);

  return (
    <>
      {/* Announces changes, e.g. after "Add to cart" closes the dialog. */}
      <p className="sr-only" role="status" aria-live="polite">{count > 0 ? `Cart: ${count} ${count === 1 ? "item" : "items"}` : ""}</p>
      {(count > 0 || last) && (
        <div className="sticky bottom-0 z-20 border-t border-line bg-canvas/95 backdrop-blur">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            {last ? (
              <Link href="/order" className="text-sm font-semibold underline underline-offset-2">Your order #{last.orderNumber}</Link>
            ) : <span />}
            {count > 0 && (
              <Link href="/checkout" className={brandButton()} style={{ borderRadius: "var(--brand-radius)" }}>
                View cart · {count} {count === 1 ? "item" : "items"} · {formatMoney(total, currency)}
              </Link>
            )}
          </div>
        </div>
      )}
    </>
  );
}

"use client";

import { useState } from "react";
import type { PublicCategory } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { rebuildOrder } from "@repo/core/storefront-rules";
import { CheckIcon, RotateIcon } from "@/components/ui";
import { brandButton } from "./brand-button";
import { addToCart, useLastOrder } from "./cart";

/**
 * "Order again" for a returning customer (ADR-025): their last order on this device, rebuilt
 * from today's menu. Nothing is stored on the server; hidden when nothing can be re-ordered.
 */
export function OrderAgain({ menu, currency, maxQuantity, closedText }: {
  menu: PublicCategory[]; currency: string; maxQuantity: number; closedText: string | null;
}) {
  const last = useLastOrder();
  const [added, setAdded] = useState(false);
  const lines = last?.lines ? rebuildOrder(last.lines, menu, maxQuantity) : [];
  if (!last || lines.length === 0) return null;
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  const total = lines.reduce((n, l) => n + l.unitPriceMinor * l.quantity, 0);
  const summary = lines.map((l) => (l.quantity > 1 ? `${l.quantity} × ${l.name}` : l.name)).join(", ");

  const addAll = () => {
    for (const l of lines) addToCart({ ...l }, maxQuantity);
    setAdded(true);
  };

  return (
    <section aria-labelledby="order-again-title" className="mt-8 flex flex-col gap-4 rounded-[calc(var(--brand-radius)+8px)] bg-panel p-5 text-panel-fg sm:flex-row sm:items-center sm:p-6">
      <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-full bg-accent text-accent-fg"><RotateIcon className="size-6" /></span>
      <div className="min-w-0 flex-1">
        <h2 id="order-again-title" className="text-xl font-extrabold tracking-tight">Order again</h2>
        <p className="mt-0.5 line-clamp-2 text-sm opacity-85">
          Your last order #{last.orderNumber}: {summary}
        </p>
      </div>
      {closedText ? (
        <p className="text-sm font-semibold opacity-85">Available when we&apos;re open</p>
      ) : added ? (
        <p role="status" className="inline-flex items-center gap-1.5 font-bold"><CheckIcon className="size-5" /> Added to your cart</p>
      ) : (
        <button type="button" onClick={addAll} className={brandButton("primary", "shrink-0 px-5 py-3 text-base")}>
          Add {count} {count === 1 ? "item" : "items"} · {formatMoney(total, currency)}
        </button>
      )}
    </section>
  );
}

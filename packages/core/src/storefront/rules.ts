// Storefront rules with no database code, safe in the browser (@repo/core/storefront-rules).
import type { PublicCategory } from "./storefront";

/** A line of a past order, as the browser remembers it. */
export type PastLine = { itemId: string; variantId: string | null; optionIds: string[]; quantity: number };
/** The same line priced from today's menu, ready for the cart. */
export type RebuiltLine = PastLine & { name: string; detail: string; unitPriceMinor: number };

/**
 * "Order again" (ADR-025): the lines of a past order that can still be ordered exactly as
 * before, priced from today's menu. A line whose item is gone or sold out, whose size or
 * options were removed, or whose option choices no longer fit the group's rules is left out.
 * Prices shown are for display; checkout always asks the server.
 */
export function rebuildOrder(lines: readonly PastLine[], menu: readonly PublicCategory[], maxQuantity: number): RebuiltLine[] {
  const items = new Map(menu.flatMap((c) => c.items).map((i) => [i.id, i]));
  const rebuilt: RebuiltLine[] = [];
  for (const line of lines) {
    const item = items.get(line.itemId);
    if (!item || !item.available || !Number.isInteger(line.quantity) || line.quantity < 1) continue;
    const size = line.variantId === null ? null : item.sizes.find((s) => s.id === line.variantId);
    // A size must be chosen exactly when the item has sizes.
    if (size === undefined || (item.sizes.length > 0) !== (size !== null)) continue;
    const options = line.optionIds.map((id) => item.optionGroups.flatMap((g) => g.options).find((o) => o.id === id));
    if (options.some((o) => o === undefined)) continue;
    const fits = item.optionGroups.every((g) => {
      const n = line.optionIds.filter((id) => g.options.some((o) => o.id === id)).length;
      return n >= g.minSelections && n <= g.maxSelections;
    });
    if (!fits) continue;
    const picked = options as NonNullable<(typeof options)[number]>[];
    rebuilt.push({
      itemId: item.id,
      variantId: size?.id ?? null,
      optionIds: [...line.optionIds],
      quantity: Math.min(line.quantity, maxQuantity),
      name: item.name,
      detail: [size?.name, ...picked.map((o) => o.name)].filter(Boolean).join(" · "),
      unitPriceMinor: (size ? size.priceMinor : item.priceMinor) + picked.reduce((n, o) => n + o.priceDeltaMinor, 0),
    });
  }
  return rebuilt;
}

/** How long each promo banner shows before the carousel moves on (ADR-025). */
export const BANNER_INTERVAL_MS = 6000;

/** The banner `delta` places from `index`, wrapping round at either end (0 with no banners). */
export function carouselStep(index: number, count: number, delta: number): number {
  if (!Number.isInteger(count) || count < 1) return 0;
  const from = Number.isInteger(index) ? index : 0;
  return (((from + delta) % count) + count) % count;
}

// Catalog rules with no database code, safe to import in the browser (@repo/core/menu-rules).

/** An option group's rule in plain words, for staff now and customers later: "Optional, up to 3". */
export function describeSelectionRule(min: number, max: number): string {
  if (min === 0) return max === 1 ? "Optional, pick one" : `Optional, up to ${max}`;
  if (min === max) return min === 1 ? "Required, pick one" : `Required, pick ${min}`;
  return `Required, pick ${min} to ${max}`;
}

// Item badges (ADR-025): a short fixed list so every storefront shows them the same way.
export const BADGES = ["new", "bestseller", "spicy", "deal", "vegetarian"] as const;
export type Badge = (typeof BADGES)[number];
export const BADGE_LABELS: Record<Badge, string> = {
  new: "New", bestseller: "Bestseller", spicy: "Spicy", deal: "Deal", vegetarian: "Vegetarian",
};
export const MAX_BADGES = 2;

/** Known badges only, in the fixed order, without repeats (for data read back from storage). */
export function cleanBadges(values: readonly string[]): Badge[] {
  return BADGES.filter((b) => values.includes(b));
}

/**
 * Whether a customer can add the item straight from its card, without opening it: it has no
 * sizes and no option groups at all. Items with add-ons open their sheet, so customers see
 * the add-ons even when they're optional.
 */
export function quickAddable(item: { sizes: readonly unknown[]; optionGroups: readonly unknown[] }): boolean {
  return item.sizes.length === 0 && item.optionGroups.length === 0;
}

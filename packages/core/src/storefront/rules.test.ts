import { describe, expect, it } from "vitest";
import type { PublicCategory, PublicItem } from "./storefront";
import { rebuildOrder } from "./rules";

const item = (over: Partial<PublicItem>): PublicItem => ({
  id: "i", name: "Item", description: null, priceMinor: 500, sizes: [], available: true, imageAssetId: null,
  optionGroups: [], featured: false, badges: [], ...over,
});
const menu: PublicCategory[] = [{
  id: "c", name: "Mains", slug: "mains", imageAssetId: null,
  items: [
    item({ id: "burger", name: "Burger", priceMinor: 500 }),
    item({
      id: "fries", name: "Fries", priceMinor: 200,
      sizes: [{ id: "s", name: "Small", priceMinor: 200 }, { id: "l", name: "Large", priceMinor: 350 }],
      optionGroups: [{ id: "dip", name: "Dip", minSelections: 1, maxSelections: 1, options: [{ id: "ketchup", name: "Ketchup", priceDeltaMinor: 50 }, { id: "mayo", name: "Mayo", priceDeltaMinor: 0 }] }],
    }),
    item({ id: "shake", name: "Shake", available: false }),
  ],
}];

describe("rebuildOrder", () => {
  it("prices lines from today's menu with their size and options", () => {
    expect(rebuildOrder([
      { itemId: "burger", variantId: null, optionIds: [], quantity: 2 },
      { itemId: "fries", variantId: "l", optionIds: ["ketchup"], quantity: 1 },
    ], menu, 20)).toEqual([
      { itemId: "burger", variantId: null, optionIds: [], quantity: 2, name: "Burger", detail: "", unitPriceMinor: 500 },
      { itemId: "fries", variantId: "l", optionIds: ["ketchup"], quantity: 1, name: "Fries", detail: "Large · Ketchup", unitPriceMinor: 400 },
    ]);
  });

  it("leaves out lines that can't be ordered as before", () => {
    expect(rebuildOrder([
      { itemId: "gone", variantId: null, optionIds: [], quantity: 1 },
      { itemId: "shake", variantId: null, optionIds: [], quantity: 1 }, // sold out
      { itemId: "fries", variantId: "xl", optionIds: ["mayo"], quantity: 1 }, // size removed
      { itemId: "fries", variantId: null, optionIds: ["mayo"], quantity: 1 }, // size now needed
      { itemId: "fries", variantId: "s", optionIds: [], quantity: 1 }, // required dip missing
      { itemId: "fries", variantId: "s", optionIds: ["bbq"], quantity: 1 }, // option removed
      { itemId: "burger", variantId: "s", optionIds: [], quantity: 1 }, // no sizes now
      { itemId: "burger", variantId: null, optionIds: [], quantity: 0 },
    ], menu, 20)).toEqual([]);
  });

  it("caps quantities at the per-line limit", () => {
    expect(rebuildOrder([{ itemId: "burger", variantId: null, optionIds: [], quantity: 50 }], menu, 20)[0]?.quantity).toBe(20);
  });
});

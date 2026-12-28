import { describe, expect, it } from "vitest";
import { priceCart, type BranchTerms, type CartLineInput, type CatalogItem } from "./pricing";

const burger: CatalogItem = {
  id: "burger", name: "Burger", basePriceMinor: 35_000, orderable: true, variants: [],
  groups: [{ id: "sauces", name: "Sauces", minSelections: 0, maxSelections: 2, options: [
    { id: "extra", name: "Extra sauce", priceDeltaMinor: 2_000 },
    { id: "mayo", name: "Mayo", priceDeltaMinor: 0 },
  ] }],
};
const fries: CatalogItem = {
  id: "fries", name: "Fries", basePriceMinor: 15_000, orderable: true,
  variants: [{ id: "s", name: "Small", priceDeltaMinor: 0 }, { id: "l", name: "Large", priceDeltaMinor: 10_000 }, { id: "kids", name: "Kids", priceDeltaMinor: -20_000 }],
  groups: [{ id: "dips", name: "a dip", minSelections: 1, maxSelections: 1, options: [{ id: "ketchup", name: "Ketchup", priceDeltaMinor: 0 }] }],
};
const catalog = new Map([burger, fries].map((i) => [i.id, i]));
const branch: BranchTerms = { pickupEnabled: true, deliveryEnabled: true, deliveryFeeMinor: 8_000, minOrderMinor: 50_000 };
const line = (itemId: string, quantity: number, variantId: string | null = null, optionIds: string[] = []): CartLineInput => ({ itemId, variantId, optionIds, quantity });
const price = (lines: CartLineInput[], fulfillment: "pickup" | "delivery" = "delivery", terms = branch) =>
  priceCart({ lines, catalog, branch: terms, fulfillment, currency: "PKR" });

describe("priceCart", () => {
  it("prices the spec's example (11.4) without the discount", () => {
    const q = price([line("burger", 2, null, ["extra"]), line("fries", 1, "s", ["ketchup"])]);
    expect(q.lines.map((l) => [l.name, l.unitPriceMinor, l.quantity, l.lineTotalMinor])).toEqual([
      ["Burger", 37_000, 2, 74_000], ["Fries", 15_000, 1, 15_000],
    ]);
    expect(q).toMatchObject({ subtotalMinor: 89_000, deliveryMinor: 8_000, totalMinor: 97_000, meetsMinimum: true, currency: "PKR" });
    expect(q.lines[0]!.options).toEqual([{ id: "extra", groupName: "Sauces", name: "Extra sauce", priceDeltaMinor: 2_000 }]);
    expect(q.lines[1]).toMatchObject({ variantName: "Small", basePriceMinor: 15_000 });
  });

  it("charges no delivery fee for pickup and reports the minimum", () => {
    const q = price([line("fries", 1, "l", ["ketchup"])], "pickup");
    expect(q).toMatchObject({ subtotalMinor: 25_000, deliveryMinor: 0, totalMinor: 25_000, meetsMinimum: false, minOrderMinor: 50_000 });
  });

  it("never lets a size take the price below zero", () => {
    expect(price([line("fries", 1, "kids", ["ketchup"])]).lines[0]).toMatchObject({ basePriceMinor: 0, unitPriceMinor: 0 });
  });

  it("gives the same fingerprint for the same cart and a new one when a price changes", () => {
    const cart = [line("burger", 1)];
    const a = price(cart).signature;
    expect(price(cart).signature).toBe(a);
    const dearer = new Map(catalog).set("burger", { ...burger, basePriceMinor: 36_000 });
    expect(priceCart({ lines: cart, catalog: dearer, branch, fulfillment: "delivery", currency: "PKR" }).signature).not.toBe(a);
    expect(price(cart, "delivery", { ...branch, deliveryFeeMinor: 9_000 }).signature).not.toBe(a);
  });

  it("refuses carts that can't be ordered, naming the line", () => {
    const refused = (lines: CartLineInput[], message: string, fulfillment: "pickup" | "delivery" = "delivery", terms = branch) =>
      expect(() => price(lines, fulfillment, terms)).toThrowError(expect.objectContaining({ code: "VALIDATION_FAILED", message }));
    refused([], "Your cart is empty.");
    refused([line("pizza", 1)], "This item isn't available any more.");
    refused([line("fries", 1, null, ["ketchup"])], "Choose a size for Fries.");
    refused([line("burger", 1, "s")], "Burger doesn't come in sizes.");
    refused([line("fries", 1, "s")], "Choose a dip for Fries.");
    refused([line("burger", 1, null, ["extra", "extra"])], "Each option can be chosen once.");
    refused([line("burger", 1, null, ["ketchup"])], "An option you chose for Burger isn't available any more.");
    refused([line("burger", 0)], "Choose a quantity from 1 to 20.");
    refused([line("burger", 21)], "Choose a quantity from 1 to 20.");
    refused([line("burger", 1.5)], "Choose a quantity from 1 to 20.");
    refused([line("burger", 20), line("burger", 20), line("burger", 11)], "An order can have at most 50 items.");
    refused([line("burger", 1)], "This branch doesn't deliver.", "delivery", { ...branch, deliveryEnabled: false });
    refused([line("burger", 1)], "This branch doesn't offer pickup.", "pickup", { ...branch, pickupEnabled: false });
    const closed = new Map(catalog).set("burger", { ...burger, orderable: false });
    expect(() => priceCart({ lines: [line("burger", 1)], catalog: closed, branch, fulfillment: "pickup", currency: "PKR" }))
      .toThrowError(expect.objectContaining({ fields: { "lines.0": "This item isn't available any more." } }));
  });

  it("enforces a group's maximum", () => {
    const strict = new Map(catalog).set("burger", { ...burger, groups: [{ ...burger.groups[0]!, maxSelections: 1 }] });
    expect(() => priceCart({ lines: [line("burger", 1, null, ["extra", "mayo"])], catalog: strict, branch, fulfillment: "pickup", currency: "PKR" }))
      .toThrowError(expect.objectContaining({ message: "Choose at most 1 Sauces for Burger." }));
  });
});

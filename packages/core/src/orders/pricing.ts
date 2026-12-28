// Cart pricing (spec 11.4 steps 1, 4, 5; M4 ORD-001). Pure: it prices a cart against menu
// rows the server read itself. Prices never come from the browser, only ids and quantities.
// All amounts are integer minor units in one currency (ADR-011). No tax or discounts yet.
import { createHash } from "node:crypto";
import { AppError } from "../errors";

export const MAX_LINES = 30;
export const MAX_QUANTITY_PER_LINE = 20;
export const MAX_ITEMS_PER_ORDER = 50;
/** The orders table's bound for any amount. */
const MAX_AMOUNT = 100_000_000_000;

export type Fulfillment = "pickup" | "delivery";

export type CartLineInput = { itemId: string; variantId: string | null; optionIds: string[]; quantity: number };

/** One menu item as the server read it, with what's needed to price it. */
export type CatalogItem = {
  id: string;
  name: string;
  basePriceMinor: number;
  /** Published and available, in a published category, not archived. */
  orderable: boolean;
  /** Enabled, not archived sizes. When there are any, one must be chosen. */
  variants: { id: string; name: string; priceDeltaMinor: number }[];
  /** Linked option groups that aren't archived, with their enabled options. */
  groups: {
    id: string;
    name: string;
    minSelections: number;
    maxSelections: number;
    options: { id: string; name: string; priceDeltaMinor: number }[];
  }[];
};

export type BranchTerms = {
  pickupEnabled: boolean;
  deliveryEnabled: boolean;
  deliveryFeeMinor: number;
  minOrderMinor: number;
};

export type QuoteLine = {
  itemId: string;
  name: string;
  variantId: string | null;
  variantName: string | null;
  /** The item with its size, before options (never below zero). */
  basePriceMinor: number;
  options: { id: string; groupName: string; name: string; priceDeltaMinor: number }[];
  /** One unit including its options. */
  unitPriceMinor: number;
  quantity: number;
  lineTotalMinor: number;
};

export type Quote = {
  currency: string;
  fulfillment: Fulfillment;
  lines: QuoteLine[];
  subtotalMinor: number;
  deliveryMinor: number;
  totalMinor: number;
  minOrderMinor: number;
  /** The subtotal reaches the branch's minimum order. */
  meetsMinimum: boolean;
  /**
   * Fingerprint of everything the customer pays for. Sent back at checkout: a different
   * fingerprint means the price or contents changed since the customer saw them.
   */
  signature: string;
};

const invalid = (message: string, fields?: Record<string, string>) => new AppError("VALIDATION_FAILED", message, fields);

/** Prices a cart. Throws VALIDATION_FAILED, naming the line, for anything that can't be ordered. */
export function priceCart(input: {
  lines: readonly CartLineInput[];
  catalog: ReadonlyMap<string, CatalogItem>;
  branch: BranchTerms;
  fulfillment: Fulfillment;
  currency: string;
}): Quote {
  const { lines, catalog, branch, fulfillment, currency } = input;
  if (lines.length === 0) throw invalid("Your cart is empty.");
  if (lines.length > MAX_LINES) throw invalid(`An order can have at most ${MAX_LINES} different lines.`);
  const count = lines.reduce((n, l) => n + l.quantity, 0);
  if (count > MAX_ITEMS_PER_ORDER) throw invalid(`An order can have at most ${MAX_ITEMS_PER_ORDER} items.`);
  if (fulfillment === "pickup" && !branch.pickupEnabled) throw invalid("This branch doesn't offer pickup.", { fulfillment: "Choose delivery." });
  if (fulfillment === "delivery" && !branch.deliveryEnabled) throw invalid("This branch doesn't deliver.", { fulfillment: "Choose pickup." });

  const priced = lines.map((line, i): QuoteLine => {
    const field = `lines.${i}`;
    const bad = (message: string) => invalid(message, { [field]: message });
    if (!Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > MAX_QUANTITY_PER_LINE) {
      throw bad(`Choose a quantity from 1 to ${MAX_QUANTITY_PER_LINE}.`);
    }
    const item = catalog.get(line.itemId);
    if (!item || !item.orderable) throw bad("This item isn't available any more.");

    let variant: CatalogItem["variants"][number] | null = null;
    if (item.variants.length > 0) {
      variant = item.variants.find((v) => v.id === line.variantId) ?? null;
      if (!variant) throw bad(`Choose a size for ${item.name}.`);
    } else if (line.variantId !== null) {
      throw bad(`${item.name} doesn't come in sizes.`);
    }

    if (new Set(line.optionIds).size !== line.optionIds.length) throw bad("Each option can be chosen once.");
    const chosen: QuoteLine["options"] = [];
    const seen = new Set<string>();
    for (const group of item.groups) {
      const picked = group.options.filter((o) => line.optionIds.includes(o.id));
      picked.forEach((o) => seen.add(o.id));
      if (picked.length < group.minSelections) {
        throw bad(group.minSelections === 1 ? `Choose ${group.name} for ${item.name}.` : `Choose at least ${group.minSelections} ${group.name} for ${item.name}.`);
      }
      if (picked.length > group.maxSelections) throw bad(`Choose at most ${group.maxSelections} ${group.name} for ${item.name}.`);
      chosen.push(...picked.map((o) => ({ id: o.id, groupName: group.name, name: o.name, priceDeltaMinor: o.priceDeltaMinor })));
    }
    if (seen.size !== line.optionIds.length) throw bad(`An option you chose for ${item.name} isn't available any more.`);

    const basePriceMinor = Math.max(0, item.basePriceMinor + (variant?.priceDeltaMinor ?? 0));
    const unitPriceMinor = basePriceMinor + chosen.reduce((n, o) => n + o.priceDeltaMinor, 0);
    const lineTotalMinor = unitPriceMinor * line.quantity;
    if (lineTotalMinor > MAX_AMOUNT) throw bad("This line costs more than an order allows.");
    return {
      itemId: item.id, name: item.name, variantId: variant?.id ?? null, variantName: variant?.name ?? null,
      basePriceMinor, options: chosen, unitPriceMinor, quantity: line.quantity, lineTotalMinor,
    };
  });

  const subtotalMinor = priced.reduce((n, l) => n + l.lineTotalMinor, 0);
  const deliveryMinor = fulfillment === "delivery" ? branch.deliveryFeeMinor : 0;
  const totalMinor = subtotalMinor + deliveryMinor;
  if (totalMinor > MAX_AMOUNT) throw invalid("This order costs more than an order allows.");

  const signature = createHash("sha256").update(JSON.stringify([
    currency, fulfillment, deliveryMinor, totalMinor,
    priced.map((l) => [l.itemId, l.name, l.variantId, l.variantName, l.unitPriceMinor, l.quantity,
      l.options.map((o) => [o.id, o.name, o.priceDeltaMinor])]),
  ])).digest("hex").slice(0, 32);

  return {
    currency, fulfillment, lines: priced, subtotalMinor, deliveryMinor, totalMinor,
    minOrderMinor: branch.minOrderMinor, meetsMinimum: subtotalMinor >= branch.minOrderMinor, signature,
  };
}

import type { MovementKind, WasteReason } from "@repo/core";
import { PRICE_UNIT, type BaseUnit } from "@repo/core/inventory-units";
import { formatMoney } from "@repo/core/money";

export const KIND_LABEL = { purchased: "Bought", prepared: "Made in-house" } as const;

export const MOVEMENT_LABEL: Record<MovementKind, string> = {
  purchase: "Purchase",
  waste: "Waste",
  count: "Stock count",
  sale: "Sold",
  batch_use: "Used in a batch",
  batch_make: "Batch made",
};

export const REASON_LABEL: Record<WasteReason, string> = {
  dropped: "Dropped",
  expired: "Expired",
  burnt: "Burnt",
  spoiled: "Spoiled",
  other: "Other",
};

/** Average cost per piece, kg or L: "Rs 53.33 / pc". "—" before the first purchase. */
export function costPerUnit(avgUnitCost: number, unit: BaseUnit, currency: string): string {
  if (avgUnitCost <= 0) return "—";
  const p = PRICE_UNIT[unit];
  return `${formatMoney(Math.round(avgUnitCost * p.factor), currency)} / ${p.label}`;
}

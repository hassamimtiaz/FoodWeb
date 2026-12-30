// Inventory units (ADR-023). Pure: safe in the browser. Every ingredient is stored in one base
// unit (pieces, grams or millilitres); people may type kilograms or litres, which convert.

export type BaseUnit = "piece" | "g" | "ml";
export type EntryUnit = "piece" | "g" | "kg" | "ml" | "l";

export const BASE_UNITS: readonly BaseUnit[] = ["piece", "g", "ml"];
export const BASE_UNIT_LABEL: Record<BaseUnit, string> = { piece: "Pieces", g: "Weight (grams)", ml: "Volume (millilitres)" };
/** The units someone may type for an ingredient of this base unit. */
export const ENTRY_UNITS: Record<BaseUnit, readonly EntryUnit[]> = { piece: ["piece"], g: ["kg", "g"], ml: ["l", "ml"] };
export const ENTRY_UNIT_LABEL: Record<EntryUnit, string> = { piece: "pcs", g: "g", kg: "kg", ml: "ml", l: "L" };
const FACTOR: Record<EntryUnit, number> = { piece: 1, g: 1, kg: 1000, ml: 1, l: 1000 };
const BASE_OF: Record<EntryUnit, BaseUnit> = { piece: "piece", g: "g", kg: "g", ml: "ml", l: "ml" };

/** Largest quantity accepted, in base units (matches the database check). */
export const MAX_QUANTITY = 1_000_000_000;

export const isEntryUnit = (v: unknown): v is EntryUnit => typeof v === "string" && v in FACTOR;
export const fitsUnit = (entry: EntryUnit, base: BaseUnit) => BASE_OF[entry] === base;

/** A typed quantity such as "2.5" or "1,000"; null if not a number with at most 3 decimals. */
export function parseQuantity(input: string): number | null {
  const value = input.trim().replace(/,/g, "");
  if (!/^\d{1,10}(\.\d{1,3})?$/.test(value)) return null;
  return Number(value);
}

/** Converts a typed quantity to base units, rounded to 3 decimals: 2.5 kg -> 2500 g. */
export function toBase(quantity: number, unit: EntryUnit): number {
  return Math.round(quantity * FACTOR[unit] * 1000) / 1000;
}

const trim = (n: number) => n.toLocaleString("en-GB", { maximumFractionDigits: 3 });

/** "12 pcs", "750 g", "2.5 kg", "1.2 L", "-3 pcs". Weights and volumes switch to kg / L from 1000. */
export function formatQuantity(base: number, unit: BaseUnit): string {
  if (unit === "piece") return `${trim(base)} pcs`;
  const big = Math.abs(base) >= 1000;
  if (unit === "g") return big ? `${trim(base / 1000)} kg` : `${trim(base)} g`;
  return big ? `${trim(base / 1000)} L` : `${trim(base)} ml`;
}

/** The unit a price is shown per: per piece, per kg, per L. */
export const PRICE_UNIT: Record<BaseUnit, { label: string; factor: number }> = {
  piece: { label: "pc", factor: 1 },
  g: { label: "kg", factor: 1000 },
  ml: { label: "L", factor: 1000 },
};

/** Why stock was thrown away. */
export type WasteReason = "dropped" | "expired" | "burnt" | "spoiled" | "other";
export const WASTE_REASONS: readonly WasteReason[] = ["dropped", "expired", "burnt", "spoiled", "other"];

/** Money is integer minor units (spec ADR-011). These bounds keep values JSON-safe. */
export const MAX_MINOR = 1_000_000_000_00; // 1 billion major units

export function assertMinor(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_MINOR) {
    throw new RangeError(`Invalid money amount: ${value}`);
  }
  return value;
}

/** Parses a typed amount such as "350" or "349.50" into minor units; null if invalid. */
export function parseMoney(input: string): number | null {
  const value = input.trim().replace(/,/g, "");
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return minor <= MAX_MINOR ? minor : null;
}

export function formatMoney(minor: number, currency: string, locale = "en-PK"): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

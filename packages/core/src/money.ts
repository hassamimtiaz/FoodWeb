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

/** Like parseMoney, but allows a leading minus sign (a size that costs less); null if invalid. */
export function parseMoneyDelta(input: string): number | null {
  const value = input.trim();
  const negative = value.startsWith("-");
  const minor = parseMoney(negative ? value.slice(1) : value.replace(/^\+/, ""));
  if (minor === null) return null;
  return negative ? -minor : minor;
}

/** Minor units as plain text for an input box: 35000 -> "350", 34950 -> "349.50", -5000 -> "-50". */
export function minorToInput(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const fraction = abs % 100;
  return `${sign}${whole}${fraction ? `.${String(fraction).padStart(2, "0")}` : ""}`;
}

export function formatMoney(minor: number, currency: string, locale = "en-PK"): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: minor % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

// Catalog rules with no database code, safe to import in the browser (@repo/core/menu-rules).

/** An option group's rule in plain words, for staff now and customers later: "Optional, up to 3". */
export function describeSelectionRule(min: number, max: number): string {
  if (min === 0) return max === 1 ? "Optional, pick one" : `Optional, up to ${max}`;
  if (min === max) return min === 1 ? "Required, pick one" : `Required, pick ${min}`;
  return `Required, pick ${min} to ${max}`;
}

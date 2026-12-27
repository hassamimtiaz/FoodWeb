/** Web-address part made from a name: "Chicken Strips (5 pc)" -> "chicken-strips-5-pc". */
export function slugify(name: string, fallback: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // é -> e
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50) // leaves room for a "-123" suffix within the 63-character limit
    .replace(/-+$/, "");
  return slug || fallback; // e.g. a name written only in Urdu script
}

/** The first of base, base-2, base-3, ... that isn't taken. */
export function nextFreeSlug(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

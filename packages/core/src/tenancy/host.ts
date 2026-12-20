/** Hostname parsing for tenant resolution (spec 7.1–7.3). Pure functions, no I/O. */

// Platform and operational names that can never be a tenant subdomain.
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  "www", "api", "admin", "platform", "app", "auth", "assets", "static", "cdn", "mail", "email",
  "status", "support", "help", "docs", "blog", "staging", "dev", "test", "localhost", "internal",
]);

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

export function isValidSlug(slug: string): boolean {
  return SLUG.test(slug) && !slug.includes("--");
}

export function isReservedSlug(slug: string): boolean {
  return RESERVED_SLUGS.has(slug);
}

/**
 * Lowercases, strips one trailing dot and a valid port. Returns null for anything that
 * isn't a plain DNS hostname: credentials, paths, IP literals, malformed labels.
 */
export function normalizeHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let host = raw.trim().toLowerCase();
  const port = host.match(/:(\d{1,5})$/);
  if (port) {
    if (Number(port[1]) > 65535) return null;
    host = host.slice(0, -port[0].length);
  }
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (!host || host.length > 253) return null;
  const labels = host.split(".");
  if (!labels.every((l) => LABEL.test(l))) return null;
  if (labels.every((l) => /^\d+$/.test(l))) return null; // IPv4 literal
  return host;
}

/** The tenant slug when `host` is exactly `{slug}.{baseDomain}`, else null. */
export function subdomainSlug(host: string, baseDomain: string): string | null {
  const suffix = `.${baseDomain}`;
  if (!host.endsWith(suffix)) return null;
  const slug = host.slice(0, -suffix.length);
  if (slug.includes(".") || !isValidSlug(slug) || isReservedSlug(slug)) return null;
  return slug;
}

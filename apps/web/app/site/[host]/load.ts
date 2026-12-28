import { cache } from "react";
import { getStorefront, resolveSite, type Site, type Storefront } from "@repo/core";
import { pools } from "@/lib/server/db";

export type LoadedSite = { site: Site; storefront: Storefront | null };

/**
 * The business behind this storefront host and, unless it's still being set up, its public
 * storefront. Cached for one request (metadata and page share it). The host comes from
 * proxy.ts and is checked against the registry here; null means 404.
 */
export const loadSite = cache(async (encodedHost: string): Promise<LoadedSite | null> => {
  const site = await resolveSite(pools().platform, decodeURIComponent(encodedHost));
  if (!site) return null;
  // Setting up: nothing is published yet, so nothing is read.
  if (site.status === "onboarding") return { site, storefront: null };
  return { site, storefront: await getStorefront(pools().router, site) };
});

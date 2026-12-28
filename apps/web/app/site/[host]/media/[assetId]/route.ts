import { publicImageUrl, resolveSite } from "@repo/core";
import { mediaDeps, pools } from "@/lib/server/db";

/**
 * A storefront image (published logo, or the photo of an item on the public menu) through
 * the storefront's own address. The bucket stays private: after checking, this redirects to
 * a 10-minute signed link (ADR-021, spec 15.4). Anything else is 404.
 */
export async function GET(_request: Request, { params }: RouteContext<"/site/[host]/media/[assetId]">) {
  const { host, assetId } = await params;
  const site = await resolveSite(pools().platform, decodeURIComponent(host));
  const link = site && site.status !== "onboarding" ? await publicImageUrl(mediaDeps(), site, assetId) : null;
  if (!link) return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  return new Response(null, {
    status: 302,
    // Shorter than the link's lifetime, and per browser only (the link is a bearer link).
    headers: { Location: link, "Cache-Control": "private, max-age=300" },
  });
}

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandFrame, BrandHeader } from "../../../_storefront/storefront-view";
import { loadSite } from "../load";
import { TrackOrder } from "./track-order";

export const dynamic = "force-dynamic";

// A capability page (spec 11.4 step 8): never indexed, no referrer; proxy.ts sends no-store.
export async function generateMetadata({ params }: PageProps<"/site/[host]/order">): Promise<Metadata> {
  const loaded = await loadSite((await params).host);
  const name = loaded?.storefront?.theme.brandName;
  return { title: name ? `Your order · ${name}` : "Your order", robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function OrderPage({ params }: PageProps<"/site/[host]/order">) {
  const loaded = await loadSite((await params).host);
  if (!loaded?.storefront) notFound();
  const { storefront } = loaded;
  const logoUrl = storefront.logoAssetId ? `/media/${storefront.logoAssetId}` : undefined;
  return (
    <BrandFrame theme={storefront.theme} className="flex min-h-dvh flex-1 flex-col">
      <BrandHeader theme={storefront.theme} logoUrl={logoUrl} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <TrackOrder timeZone={storefront.timeZone} phone={storefront.contact.phone} />
      </main>
    </BrandFrame>
  );
}

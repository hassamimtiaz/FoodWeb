import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MAX_QUANTITY_PER_LINE } from "@repo/core";
import { Card, EmptyState, StoreIcon } from "@/components/ui";
import { BrandFrame, BrandHeader, StorefrontView } from "../../_storefront/storefront-view";
import { loadSite } from "./load";

// Status, hours and menu change at any time; every request reads them (no shared cache yet).
export const dynamic = "force-dynamic";

const mediaUrl = (assetId: string) => `/media/${assetId}`;

export async function generateMetadata({ params }: PageProps<"/site/[host]">): Promise<Metadata> {
  const loaded = await loadSite((await params).host);
  if (!loaded) return { title: "Page not found", robots: { index: false } };
  const { site, storefront } = loaded;
  if (!storefront) return { title: "Coming soon", robots: { index: false } };
  return {
    title: storefront.theme.brandName,
    description: storefront.theme.tagline || undefined,
    // Only an open (active) storefront may be indexed (spec 13.3).
    robots: site.status === "active" ? undefined : { index: false },
  };
}

export default async function StorefrontPage({ params }: PageProps<"/site/[host]">) {
  const loaded = await loadSite((await params).host);
  if (!loaded) notFound();
  const { site, storefront } = loaded;

  if (!storefront) {
    return (
      <main className="grid flex-1 place-items-center px-4 py-24">
        <Card className="w-full max-w-md">
          <EmptyState as="h1" icon={StoreIcon} title="Coming soon">
            This restaurant is getting ready. Check back soon.
          </EmptyState>
        </Card>
      </main>
    );
  }

  if (site.status === "suspended") {
    return (
      <BrandFrame theme={storefront.theme} className="flex min-h-dvh flex-1 flex-col">
        <BrandHeader theme={storefront.theme} logoUrl={storefront.logoAssetId ? mediaUrl(storefront.logoAssetId) : undefined} />
        <main className="mx-auto w-full max-w-xl flex-1 px-4 py-24 text-center">
          <h1 className="text-2xl font-bold">Temporarily unavailable</h1>
          <p className="mt-2">{storefront.theme.brandName} isn&apos;t taking orders online right now. Please check back later.</p>
        </main>
      </BrandFrame>
    );
  }

  return <StorefrontView storefront={storefront} imageUrl={mediaUrl} ordering={{ maxQuantity: MAX_QUANTITY_PER_LINE }} />;
}

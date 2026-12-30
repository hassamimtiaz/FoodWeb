import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MAX_QUANTITY_PER_LINE } from "@repo/core";
import { ArrowLeftIcon } from "@/components/ui";
import { BrandFrame, BrandHeader } from "../../../_storefront/storefront-view";
import { loadSite } from "../load";
import { CheckoutForm } from "./checkout-form";

export const dynamic = "force-dynamic";

// Never indexed; no referrer leaves this page (spec 13.3). proxy.ts also sends no-store.
export async function generateMetadata({ params }: PageProps<"/site/[host]/checkout">): Promise<Metadata> {
  const loaded = await loadSite((await params).host);
  const name = loaded?.storefront?.theme.brandName;
  return { title: name ? `Checkout · ${name}` : "Checkout", robots: { index: false, follow: false }, referrer: "no-referrer" };
}

export default async function CheckoutPage({ params }: PageProps<"/site/[host]/checkout">) {
  const loaded = await loadSite((await params).host);
  if (!loaded?.storefront) notFound();
  const { site, storefront } = loaded;
  const logoUrl = storefront.logoAssetId ? `/media/${storefront.logoAssetId}` : undefined;

  return (
    <BrandFrame theme={storefront.theme} className="flex min-h-dvh flex-1 flex-col">
      <BrandHeader theme={storefront.theme} logoUrl={logoUrl} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 sm:py-10">
        <Link href="/" className="inline-flex items-center gap-1.5 text-sm font-semibold underline-offset-4 hover:underline"><ArrowLeftIcon className="size-4" /> Back to the menu</Link>
        <h1 className="mt-4 mb-6 text-3xl font-extrabold tracking-tight sm:text-4xl">Checkout</h1>
        {site.status === "active" ? (
          <CheckoutForm
            currency={storefront.currency}
            maxQuantity={MAX_QUANTITY_PER_LINE}
            branches={storefront.branches.map((b) => ({ id: b.id, name: b.name, address: b.address, pickupEnabled: b.pickupEnabled, deliveryEnabled: b.deliveryEnabled }))}
          />
        ) : (
          <p className="font-semibold">{storefront.theme.brandName} isn&apos;t taking orders online right now.</p>
        )}
      </main>
    </BrandFrame>
  );
}

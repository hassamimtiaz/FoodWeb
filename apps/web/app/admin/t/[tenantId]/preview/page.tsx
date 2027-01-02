import type { Metadata } from "next";
import Link from "next/link";
import { previewStorefront, viewUrls } from "@repo/core";
import { Alert, ArrowLeftIcon, buttonStyles } from "@/components/ui";
import { mediaDeps, pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { StorefrontView } from "../../../../_storefront/storefront-view";
import { requireSettingsEditor } from "../settings/settings-frame";

export const metadata: Metadata = { title: "Storefront preview", robots: { index: false } };

/**
 * The storefront as customers will see it, but with the draft branding, for staff who can
 * edit branding. Images use short signed links instead of the storefront's /media route.
 */
export default async function StorefrontPreviewPage({ params }: PageProps<"/admin/t/[tenantId]/preview">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/preview`);
  requireSettingsEditor(ctx);
  const storefront = await previewStorefront(pools().router, ctx).catch(handleAppError);
  const ids = [
    storefront.logoAssetId,
    storefront.coverAssetId,
    ...storefront.menu.flatMap((c) => [c.imageAssetId, ...c.items.map((i) => i.imageAssetId)]),
    ...storefront.banners.map((b) => b.imageAssetId),
  ].filter((id): id is string => id !== null);
  const urls = await viewUrls(mediaDeps(), ctx, ids).catch(handleAppError);

  return (
    <div className="flex min-h-full flex-col">
      <div className="border-b border-line bg-surface px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3">
          <Link href={`/t/${tenantId}/settings/branding`} className={buttonStyles({ variant: "secondary", size: "sm" })}>
            <ArrowLeftIcon className="mr-1.5" /> Back to branding
          </Link>
          <Alert className="flex-1" title="Preview with your draft branding">
            Customers see your published branding until you publish. Ordering isn&apos;t available yet.
          </Alert>
        </div>
      </div>
      <StorefrontView storefront={storefront} imageUrl={(id) => urls.get(id)} homeHref={null} />
    </div>
  );
}

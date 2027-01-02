import type { Metadata } from "next";
import { getAdminMenu, getStorefrontSettings, listBanners, viewUrls } from "@repo/core";
import { mediaDeps, pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { SettingsFrame, requireSettingsEditor } from "../settings-frame";
import { BannersCard } from "./banners-card";
import { StorefrontForm } from "./storefront-form";

export const metadata: Metadata = { title: "Storefront settings", robots: { index: false } };

export default async function StorefrontSettingsPage({ params }: PageProps<"/admin/t/[tenantId]/settings/storefront">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/settings/storefront`);
  requireSettingsEditor(ctx);
  const [settings, menu, banners] = await Promise.all([
    getStorefrontSettings(pools().router, ctx),
    getAdminMenu(pools().router, ctx),
    listBanners(pools().router, ctx),
  ]).catch(handleAppError);
  const urls = await viewUrls(mediaDeps(), ctx, banners.map((b) => b.imageAssetId)).catch(handleAppError);
  const categories = menu.map((c) => ({ id: c.id, name: c.name }));
  const items = menu.flatMap((c) => c.items.map((i) => ({ id: i.id, name: menu.length > 1 ? `${i.name} (${c.name})` : i.name })));
  return (
    <SettingsFrame
      ctx={ctx}
      active="storefront"
      description="What your storefront promotes. Changes show on your storefront straight away."
    >
      <div className="space-y-6">
        <BannersCard
          tenantId={tenantId}
          banners={banners.map((b) => ({ ...b, url: urls.get(b.imageAssetId) ?? null }))}
          categories={categories}
          items={items}
        />
        <StorefrontForm tenantId={tenantId} settings={settings} categories={categories} />
      </div>
    </SettingsFrame>
  );
}

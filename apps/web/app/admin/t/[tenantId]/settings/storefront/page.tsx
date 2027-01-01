import type { Metadata } from "next";
import { getStorefrontSettings, listCategoryOptions } from "@repo/core";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { SettingsFrame, requireSettingsEditor } from "../settings-frame";
import { StorefrontForm } from "./storefront-form";

export const metadata: Metadata = { title: "Storefront settings", robots: { index: false } };

export default async function StorefrontSettingsPage({ params }: PageProps<"/admin/t/[tenantId]/settings/storefront">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/settings/storefront`);
  requireSettingsEditor(ctx);
  const [settings, categories] = await Promise.all([
    getStorefrontSettings(pools().router, ctx),
    listCategoryOptions(pools().router, ctx),
  ]).catch(handleAppError);
  return (
    <SettingsFrame
      ctx={ctx}
      active="storefront"
      description="What your storefront promotes. Changes show on your storefront straight away."
    >
      <StorefrontForm tenantId={tenantId} settings={settings} categories={categories} />
    </SettingsFrame>
  );
}

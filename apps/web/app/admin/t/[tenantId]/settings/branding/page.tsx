import type { Metadata } from "next";
import Link from "next/link";
import { getBranding, getBusinessSettings, viewUrls } from "@repo/core";
import { buttonStyles } from "@/components/ui";
import { mediaDeps, pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { SettingsFrame, requireSettingsEditor } from "../settings-frame";
import { BrandingForm } from "./branding-form";

export const metadata: Metadata = { title: "Branding", robots: { index: false } };

export default async function BrandingPage({ params }: PageProps<"/admin/t/[tenantId]/settings/branding">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/settings/branding`);
  requireSettingsEditor(ctx);
  const [branding, settings] = await Promise.all([
    getBranding(pools().router, ctx),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);
  const logoId = branding.draftLogoAssetId;
  const coverId = branding.draftCoverAssetId;
  const urls = await viewUrls(mediaDeps(), ctx, [logoId, coverId].filter((id): id is string => id !== null));
  const logoUrl = logoId ? urls.get(logoId) : undefined;
  const coverUrl = coverId ? urls.get(coverId) : undefined;
  const publishedAt = branding.published
    ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: settings.timezone }).format(branding.published.publishedAt)
    : null;

  return (
    <SettingsFrame
      ctx={ctx}
      active="branding"
      description="Your name, logo, cover photo and colours. Save a draft, check the preview, then publish."
      actions={<Link href={`/t/${tenantId}/preview`} className={buttonStyles({ variant: "secondary" })}>Preview storefront</Link>}
    >
      <BrandingForm
        tenantId={tenantId}
        draft={branding.draft}
        revision={branding.draftRevision}
        logo={logoId && logoUrl ? { assetId: logoId, url: logoUrl } : null}
        cover={coverId && coverUrl ? { assetId: coverId, url: coverUrl } : null}
        published={publishedAt ? { at: publishedAt } : null}
        hasUnpublishedChanges={branding.hasUnpublishedChanges}
      />
    </SettingsFrame>
  );
}

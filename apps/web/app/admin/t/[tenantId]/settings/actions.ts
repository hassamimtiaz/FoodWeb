"use server";

import {
  createBanner, deleteBanner, moveBanner, setBannerActive, updateBanner, type BannerInput,
  finishUpload, isAppError, publishBranding, requireTenantAccess, retryDelivery, saveBrandingDraft, saveContactDetails,
  saveNotificationSettings, saveStorefrontSettings, startUpload, type TenantContext,
} from "@repo/core";
import { mediaDeps, pools } from "@/lib/server/db";
import { sendNotificationsSoon } from "@/lib/server/outbox";
import { getPrincipal } from "@/lib/server/session";

// No redirect() here (ADR-018). The core services check membership and `branding.manage`;
// nothing here grants access.

type Fields = Readonly<Record<string, string>>;
export type ActionResult = { error?: string; fields?: Fields };
export type BrandingFormState = ActionResult & { savedRevision?: number; savedAt?: number };
export type PublishState = ActionResult & { publishedRevision?: number };
export type ContactFormState = ActionResult & { savedAt?: number };
export type NotificationsFormState = ActionResult & { savedAt?: number };
export type StorefrontFormState = ActionResult & { savedAt?: number };
export type BannerFormState = ActionResult & { savedAt?: number };
export type BannerCommand = "on" | "off" | "up" | "down" | "delete";
export type RetryResult = ActionResult & { ok?: true };
export type LogoUploadStart = ActionResult & { assetId?: string; uploadUrl?: string };
export type LogoUploadDone = ActionResult & { assetId?: string; url?: string };

const SESSION_ENDED = "Your session ended. Sign in again.";

async function asMember<T extends ActionResult>(
  tenantId: string, work: (ctx: TenantContext) => Promise<T>, onError?: (e: { message: string; fields?: Fields }) => T,
): Promise<T> {
  const fail = onError ?? ((e) => ({ error: e.message, fields: e.fields }) as T);
  const principal = await getPrincipal();
  if (!principal) return fail({ message: SESSION_ENDED });
  try {
    const ctx = await requireTenantAccess(pools().platform, principal, tenantId);
    return await work(ctx);
  } catch (e) {
    if (isAppError(e)) return fail({ message: e.message, fields: e.fields });
    throw e;
  }
}

const text = (form: FormData, key: string, max: number) => String(form.get(key) ?? "").slice(0, max);

export async function saveBrandingAction(tenantId: string, _prev: BrandingFormState, form: FormData): Promise<BrandingFormState> {
  return asMember<BrandingFormState>(tenantId, async (ctx) => {
    const { draftRevision } = await saveBrandingDraft(pools().router, ctx, {
      brandName: text(form, "brandName", 200),
      tagline: text(form, "tagline", 300),
      template: text(form, "template", 40),
      primaryColor: text(form, "primaryColor", 20),
      secondaryColor: text(form, "secondaryColor", 20),
      backgroundColor: text(form, "backgroundColor", 20),
      font: text(form, "font", 40),
      radius: text(form, "radius", 40),
      logoAssetId: text(form, "logoAssetId", 36) || null,
      coverAssetId: text(form, "coverAssetId", 36) || null,
    }, Number(text(form, "revision", 12)));
    return { savedRevision: draftRevision, savedAt: Date.now() };
  });
}

export async function publishBrandingAction(tenantId: string, revision: number): Promise<PublishState> {
  return asMember<PublishState>(tenantId, async (ctx) => {
    const { publishedRevision } = await publishBranding(pools().router, ctx, Number(revision));
    return { publishedRevision };
  });
}

export async function saveContactAction(tenantId: string, _prev: ContactFormState, form: FormData): Promise<ContactFormState> {
  return asMember<ContactFormState>(tenantId, async (ctx) => {
    await saveContactDetails(pools().router, ctx, {
      phone: text(form, "phone", 60),
      whatsapp: text(form, "whatsapp", 60),
      email: text(form, "email", 300),
      address: text(form, "address", 600),
      instagram: text(form, "instagram", 600),
      facebook: text(form, "facebook", 600),
      tiktok: text(form, "tiktok", 600),
    });
    return { savedAt: Date.now() };
  });
}

// Storefront settings (ADR-025): offer bar, cart suggestion and home sections.
export async function saveStorefrontAction(tenantId: string, _prev: StorefrontFormState, form: FormData): Promise<StorefrontFormState> {
  return asMember<StorefrontFormState>(tenantId, async (ctx) => {
    await saveStorefrontSettings(pools().router, ctx, {
      announcementText: text(form, "announcementText", 400),
      announcementCategoryId: text(form, "announcementCategoryId", 36),
      suggestionCategoryId: text(form, "suggestionCategoryId", 36),
      showFeatured: form.get("showFeatured") === "on",
      showDeals: form.get("showDeals") === "on",
      showReorder: form.get("showReorder") === "on",
    });
    return { savedAt: Date.now() };
  });
}

// Promo banners (ADR-025, slice 2). Uploads use the branding upload actions below.
export async function saveBannerAction(
  tenantId: string, bannerId: string | null, _prev: BannerFormState, form: FormData,
): Promise<BannerFormState> {
  return asMember<BannerFormState>(tenantId, async (ctx) => {
    const linkType = text(form, "linkType", 20);
    const input: BannerInput = {
      imageAssetId: text(form, "imageAssetId", 36),
      headline: text(form, "headline", 200),
      body: text(form, "body", 400),
      buttonText: text(form, "buttonText", 100),
      linkType: (linkType === "item" || linkType === "category" ? linkType : "none"),
      linkId: linkType === "item" ? text(form, "linkItemId", 36) : linkType === "category" ? text(form, "linkCategoryId", 36) : "",
      active: form.get("active") === "on",
    };
    if (bannerId) await updateBanner(pools().router, ctx, String(bannerId).slice(0, 36), input);
    else await createBanner(pools().router, ctx, input);
    return { savedAt: Date.now() };
  });
}

export async function bannerCommandAction(tenantId: string, bannerId: string, command: BannerCommand): Promise<ActionResult> {
  return asMember<ActionResult>(tenantId, async (ctx) => {
    const id = String(bannerId).slice(0, 36);
    const { router } = pools();
    if (command === "on" || command === "off") await setBannerActive(router, ctx, id, command === "on");
    else if (command === "up" || command === "down") await moveBanner(router, ctx, id, command);
    else if (command === "delete") await deleteBanner(router, ctx, id);
    return {};
  });
}

// Logos (ADR-021): the browser uploads straight to Storage with a one-time link.
export async function startLogoUploadAction(tenantId: string, file: { contentType: string; byteSize: number }): Promise<LogoUploadStart> {
  return asMember<LogoUploadStart>(
    tenantId,
    async (ctx) => startUpload(mediaDeps(), ctx, "branding", { contentType: String(file.contentType).slice(0, 100), byteSize: Number(file.byteSize) }),
    (e) => ({ error: e.fields?.file ?? e.message }),
  );
}

export async function finishLogoUploadAction(tenantId: string, assetId: string): Promise<LogoUploadDone> {
  return asMember<LogoUploadDone>(
    tenantId,
    async (ctx) => {
      const ready = await finishUpload(mediaDeps(), ctx, String(assetId).slice(0, 36));
      return { assetId: ready.assetId, url: ready.url };
    },
    (e) => ({ error: e.fields?.file ?? e.message }),
  );
}

// Order notifications (ADR-022): alert addresses, the customer email switch, and retrying an
// email that failed.
export async function saveNotificationsAction(tenantId: string, _prev: NotificationsFormState, form: FormData): Promise<NotificationsFormState> {
  return asMember<NotificationsFormState>(tenantId, async (ctx) => {
    await saveNotificationSettings(pools().router, ctx, {
      orderAlertEmails: form.getAll("orderAlertEmail").slice(0, 10).map((v) => String(v).slice(0, 300)),
      customerEmailsEnabled: form.get("customerEmails") === "on",
    });
    return { savedAt: Date.now() };
  });
}

export async function retryDeliveryAction(tenantId: string, deliveryId: string): Promise<RetryResult> {
  return asMember<RetryResult>(tenantId, async (ctx) => {
    await retryDelivery(pools().router, ctx, String(deliveryId).slice(0, 36));
    sendNotificationsSoon(ctx.tenantId);
    return { ok: true };
  });
}

// Public contact details of a business (spec 9.2 `business_settings.contact`), shown on the
// storefront. Saved straight away, like other business settings. `branding.manage` (owner,
// admin) reads and changes them. An empty field means "not shown".
import { z } from "zod";
import { parse, type Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";

export type ContactDetails = {
  phone: string | null; whatsapp: string | null; email: string | null; address: string | null;
  /** Public profile links (https), shown in the storefront footer (ADR-025). */
  instagram: string | null; facebook: string | null; tiktok: string | null;
};
/** Social links left out are cleared. */
export type ContactDetailsInput = {
  phone: string; whatsapp: string; email: string; address: string;
  instagram?: string; facebook?: string; tiktok?: string;
};

export const SOCIAL_HOSTS = {
  instagram: ["instagram.com"],
  facebook: ["facebook.com", "fb.com"],
  tiktok: ["tiktok.com"],
} as const;
const SOCIAL_NAMES = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok" } as const;

/**
 * A profile link on one network, or "". "instagram.com/name" is accepted and saved as
 * "https://instagram.com/name"; only https links to that network's own site are allowed.
 */
export function socialLinkSchema(network: keyof typeof SOCIAL_HOSTS) {
  const message = `Paste the link to your ${SOCIAL_NAMES[network]} page, like https://${SOCIAL_HOSTS[network][0]}/yourname.`;
  return z
    .string()
    .trim()
    .max(300, "Use at most 300 characters.")
    .transform((v) => (v === "" || /^https?:\/\//i.test(v) ? v : `https://${v}`))
    .refine((v) => {
      if (v === "") return true;
      try {
        const url = new URL(v);
        const host = url.hostname.toLowerCase().replace(/^(www|m)\./, "");
        return url.protocol === "https:" && !url.username && !url.password && !url.port
          && (SOCIAL_HOSTS[network] as readonly string[]).includes(host) && url.pathname.length > 1;
      } catch {
        return false;
      }
    }, message);
}

const PHONE_MESSAGE = "Enter a phone number like +92 300 1234567.";
// Digits with optional +, spaces, dashes and brackets; 6 to 15 digits (E.164 allows 15).
export const phoneSchema = z
  .string()
  .trim()
  .max(30, PHONE_MESSAGE)
  .refine((v) => v === "" || (/^\+?[0-9 ()-]+$/.test(v) && /^(?:\D*\d){6,15}\D*$/.test(v)), PHONE_MESSAGE);

const WHATSAPP_MESSAGE = "Include the country code, like +92 300 1234567.";
/** A WhatsApp number or "". WhatsApp links need the country code, so it must start with + (or 00). */
export const whatsappSchema = phoneSchema.refine((v) => v === "" || /^(\+|00)/.test(v), WHATSAPP_MESSAGE);

/** An email address or "" (not given), lowercased. */
export const emailSchema = z
  .string()
  .trim()
  .max(254, "Use at most 254 characters.")
  .refine((v) => v === "" || /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]{2,}$/.test(v), "Enter an email address like orders@example.com.")
  .transform((v) => v.toLowerCase());

const schema = z.object({
  phone: phoneSchema,
  whatsapp: whatsappSchema,
  email: emailSchema,
  // Line breaks are allowed in an address; other control characters are not.
  address: z
    .string()
    .trim()
    .max(300, "Use at most 300 characters.")
    .transform((v) => v.replace(/\r\n?/g, "\n"))
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u0009\u000B-\u001F\u007F]/.test(v), "Remove special characters from the address."),
  instagram: socialLinkSchema("instagram").default(""),
  facebook: socialLinkSchema("facebook").default(""),
  tiktok: socialLinkSchema("tiktok").default(""),
});

const orNull = (v: string) => (v === "" ? null : v);

function manage<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "branding.manage");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}

export async function getContactDetails(router: DeploymentRouter, ctx: TenantContext): Promise<ContactDetails> {
  const row = await manage(router, ctx, async (db) =>
    (await db.query<ContactDetails>(
      `select contact_phone as phone, contact_whatsapp as whatsapp, contact_email as email, contact_address as address,
              social_instagram as instagram, social_facebook as facebook, social_tiktok as tiktok
         from app.business_settings where tenant_id = $1`,
      [ctx.tenantId],
    )).rows[0],
  );
  if (!row) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
  return row;
}

export async function saveContactDetails(router: DeploymentRouter, ctx: TenantContext, input: ContactDetailsInput): Promise<ContactDetails> {
  requirePermission(ctx, "branding.manage");
  const v = parse(schema, input);
  const details: ContactDetails = {
    phone: orNull(v.phone), whatsapp: orNull(v.whatsapp), email: orNull(v.email), address: orNull(v.address),
    instagram: orNull(v.instagram), facebook: orNull(v.facebook), tiktok: orNull(v.tiktok),
  };
  const updated = await manage(router, ctx, async (db) =>
    (await db.query(
      `update app.business_settings
          set contact_phone = $2, contact_whatsapp = $3, contact_email = $4, contact_address = $5,
              social_instagram = $6, social_facebook = $7, social_tiktok = $8, updated_at = now()
        where tenant_id = $1`,
      [ctx.tenantId, details.phone, details.whatsapp, details.email, details.address,
       details.instagram, details.facebook, details.tiktok],
    )).rowCount,
  );
  if (!updated) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
  return details;
}

import type { Metadata } from "next";
import { getContactDetails } from "@repo/core";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { SettingsFrame, requireSettingsEditor } from "../settings-frame";
import { ContactForm } from "./contact-form";

export const metadata: Metadata = { title: "Contact details", robots: { index: false } };

export default async function ContactPage({ params }: PageProps<"/admin/t/[tenantId]/settings/contact">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/settings/contact`);
  requireSettingsEditor(ctx);
  const contact = await getContactDetails(pools().router, ctx).catch(handleAppError);
  return (
    <SettingsFrame ctx={ctx} active="contact" description="How customers reach you. Shown on your storefront; leave a field empty to hide it.">
      <ContactForm tenantId={tenantId} contact={contact} />
    </SettingsFrame>
  );
}

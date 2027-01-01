"use client";

import { useActionState, useState } from "react";
import type { ContactDetails } from "@repo/core";
import { Alert, Button, Card, CardHeader, Field, SpinnerIcon, TextAreaField } from "@/components/ui";
import { saveContactAction, type ContactFormState } from "../actions";

/** Public contact details, saved straight away. Inputs are controlled so typed values survive a failed save. */
export function ContactForm({ tenantId, contact }: { tenantId: string; contact: ContactDetails }) {
  const [state, formAction, pending] = useActionState<ContactFormState, FormData>(saveContactAction.bind(null, tenantId), {});
  const [phone, setPhone] = useState(contact.phone ?? "");
  const [whatsapp, setWhatsapp] = useState(contact.whatsapp ?? "");
  const [email, setEmail] = useState(contact.email ?? "");
  const [address, setAddress] = useState(contact.address ?? "");
  const [instagram, setInstagram] = useState(contact.instagram ?? "");
  const [facebook, setFacebook] = useState(contact.facebook ?? "");
  const [tiktok, setTiktok] = useState(contact.tiktok ?? "");
  const fields = state.fields ?? {};

  return (
    <form action={formAction} noValidate className="max-w-2xl space-y-6">
      {state.error && <Alert tone="danger" role="alert">{state.error}</Alert>}
      {state.savedAt && !pending && <Alert tone="success" role="status">Contact details saved.</Alert>}
      <Card>
        <CardHeader title="Contact details" />
        <div className="grid gap-5 p-5 sm:grid-cols-2">
          <Field label="Phone" name="phone" type="tel" autoComplete="off" placeholder="+92 300 1234567"
            value={phone} onChange={(e) => setPhone(e.target.value)} error={fields.phone} />
          <Field label="WhatsApp" name="whatsapp" type="tel" autoComplete="off" placeholder="+92 300 1234567"
            hint="With the country code, so the storefront's WhatsApp button works."
            value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} error={fields.whatsapp} />
          <Field label="Email" name="email" type="email" autoComplete="off" className="sm:col-span-2"
            value={email} onChange={(e) => setEmail(e.target.value)} error={fields.email} />
          <TextAreaField label="Address" name="address" maxLength={300} className="sm:col-span-2"
            value={address} onChange={(e) => setAddress(e.target.value)} error={fields.address} />
        </div>
      </Card>
      <Card>
        <CardHeader title="Social media" description="Links to your pages, shown at the bottom of your storefront." />
        <div className="grid gap-5 p-5">
          <Field label="Instagram" name="instagram" type="url" autoComplete="off" placeholder="https://instagram.com/yourname"
            value={instagram} onChange={(e) => setInstagram(e.target.value)} error={fields.instagram} />
          <Field label="Facebook" name="facebook" type="url" autoComplete="off" placeholder="https://facebook.com/yourpage"
            value={facebook} onChange={(e) => setFacebook(e.target.value)} error={fields.facebook} />
          <Field label="TikTok" name="tiktok" type="url" autoComplete="off" placeholder="https://tiktok.com/@yourname"
            value={tiktok} onChange={(e) => setTiktok(e.target.value)} error={fields.tiktok} />
        </div>
      </Card>
      <Button type="submit" disabled={pending}>{pending && <SpinnerIcon />} Save contact details</Button>
    </form>
  );
}

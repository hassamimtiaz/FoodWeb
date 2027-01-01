"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import type { CategoryOption, StorefrontSettings } from "@repo/core";
import { Alert, Button, Card, CardHeader, CheckboxField, Field, SelectField, SpinnerIcon } from "@/components/ui";
import { saveStorefrontAction, type StorefrontFormState } from "../actions";

const MAX_ANNOUNCEMENT = 140;

/** Offer bar, cart suggestion and home sections (ADR-025). Controlled, so typed values survive a failed save. */
export function StorefrontForm({ tenantId, settings, categories }: {
  tenantId: string; settings: StorefrontSettings; categories: CategoryOption[];
}) {
  const [state, formAction, pending] = useActionState<StorefrontFormState, FormData>(saveStorefrontAction.bind(null, tenantId), {});
  const [announcement, setAnnouncement] = useState(settings.announcementText ?? "");
  const [announcementCategory, setAnnouncementCategory] = useState(settings.announcementCategoryId ?? "");
  const [suggestion, setSuggestion] = useState(settings.suggestionCategoryId ?? "");
  const [featured, setFeatured] = useState(settings.showFeatured);
  const [deals, setDeals] = useState(settings.showDeals);
  const [reorder, setReorder] = useState(settings.showReorder);
  const fields = state.fields ?? {};
  const options = categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>);

  return (
    <form action={formAction} noValidate className="max-w-2xl space-y-6">
      {state.error && <Alert tone="danger" role="alert">{state.error}</Alert>}
      {state.savedAt && !pending && <Alert tone="success" role="status">Storefront settings saved.</Alert>}

      <Card>
        <CardHeader title="Offer bar" description="One line at the very top of your storefront. Leave it empty to hide the bar." />
        <div className="grid gap-5 p-5">
          <Field
            label="Text"
            name="announcementText"
            placeholder="Free dips on orders over Rs 1,500"
            maxLength={MAX_ANNOUNCEMENT}
            aside={`${announcement.length}/${MAX_ANNOUNCEMENT}`}
            value={announcement}
            onChange={(e) => setAnnouncement(e.target.value)}
            error={fields.announcementText}
          />
          <SelectField
            label="Links to"
            name="announcementCategoryId"
            hint="Tapping the bar scrolls to this category."
            value={announcementCategory}
            onChange={(e) => setAnnouncementCategory(e.target.value)}
            error={fields.announcementCategoryId}
          >
            <option value="">No link</option>
            {options}
          </SelectField>
        </div>
      </Card>

      <Card>
        <CardHeader title="Cart suggestion" description="Items from this category are offered in the cart, like “Add a drink?”. Only items with no sizes or options are shown." />
        <div className="p-5">
          <SelectField
            label="Suggest items from"
            name="suggestionCategoryId"
            value={suggestion}
            onChange={(e) => setSuggestion(e.target.value)}
            error={fields.suggestionCategoryId}
          >
            <option value="">No suggestions</option>
            {options}
          </SelectField>
        </div>
      </Card>

      <Card>
        <CardHeader title="Home page sections" description="Each section only shows when it has something in it." />
        <div className="grid gap-4 p-5">
          <CheckboxField
            label="Best sellers"
            name="showFeatured"
            checked={featured}
            onChange={(e) => setFeatured(e.target.checked)}
            hint={<>Items marked <strong>Featured</strong> on the <Link href={`/t/${tenantId}/menu`} className="font-medium underline underline-offset-4">Menu</Link>.</>}
          />
          <CheckboxField
            label="Deals"
            name="showDeals"
            checked={deals}
            onChange={(e) => setDeals(e.target.checked)}
            hint="Items with the Deal badge."
          />
          <CheckboxField
            label="Order again"
            name="showReorder"
            checked={reorder}
            onChange={(e) => setReorder(e.target.checked)}
            hint="Returning customers see their last order and can add it again in one tap. Kept in their browser only."
          />
        </div>
      </Card>

      <Button type="submit" disabled={pending}>{pending && <SpinnerIcon />} Save storefront settings</Button>
    </form>
  );
}

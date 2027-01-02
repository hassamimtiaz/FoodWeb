"use client";

import { useActionState, useEffect, useOptimistic, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { AdminBanner, BannerLinkType } from "@repo/core";
import {
  Alert, Badge, Button, Card, CardHeader, CheckboxField, ChevronDownIcon, ChevronUpIcon, Dialog, Field, ImageIcon,
  PencilIcon, PlusIcon, SelectField, SpinnerIcon, TrashIcon,
} from "@/components/ui";
import type { CropOptions } from "../../../../_components/image-cropper";
import { ImageUploadField, type UploadedImage } from "../../../../_components/image-upload-field";
import {
  bannerCommandAction, finishLogoUploadAction, saveBannerAction, startLogoUploadAction,
  type BannerCommand, type BannerFormState,
} from "../actions";

// Limits the server checks too (packages/core/src/storefront/banners.ts).
const MAX_BANNERS = 5;
const MAX_HEADLINE = 60;
const MAX_BODY = 120;
const MAX_BUTTON = 24;
const MIN_WIDTH = 800;
const BANNER_CROP: CropOptions = {
  shapes: [{ label: "Banner", ratio: 2 }], minWidth: MIN_WIDTH, minHeight: MIN_WIDTH / 2, maxOutput: 1600, format: "jpeg",
};

export type BannerRow = AdminBanner & { url: string | null };
type Option = { id: string; name: string };

/** Promo banners for the storefront carousel (ADR-025, slice 2). Changes go live straight away. */
export function BannersCard({ tenantId, banners, categories, items }: {
  tenantId: string; banners: BannerRow[]; categories: Option[]; items: Option[];
}) {
  const [editing, setEditing] = useState<BannerRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<BannerRow | null>(null);
  const full = banners.length >= MAX_BANNERS;

  return (
    <Card className="max-w-2xl">
      <CardHeader
        title="Banners"
        description="Big photos that rotate at the top of your storefront, for deals and new items. Without banners, your cover photo or colours show there."
        actions={
          <Button size="sm" variant="secondary" onClick={() => setEditing("new")} disabled={full}>
            <PlusIcon /> Add banner
          </Button>
        }
      />
      <div className="p-5">
        <p className="mb-3 text-sm text-muted">
          {banners.length} of {MAX_BANNERS} banners{full ? ". Delete one to add another." : "."}
        </p>
        {banners.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-line p-6 text-center text-sm text-muted">
            <ImageIcon className="size-6" />
            No banners yet.
          </div>
        ) : (
          <ol aria-label="Banners" className="divide-y divide-line rounded-lg border border-line">
            {banners.map((banner, i) => (
              <BannerListRow
                key={banner.id}
                tenantId={tenantId}
                banner={banner}
                first={i === 0}
                last={i === banners.length - 1}
                linkLabel={linkLabel(banner, categories, items)}
                onEdit={() => setEditing(banner)}
                onDelete={() => setDeleting(banner)}
              />
            ))}
          </ol>
        )}
      </div>
      {editing && (
        <BannerDialog
          tenantId={tenantId}
          banner={editing === "new" ? null : editing}
          categories={categories}
          items={items}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && <DeleteDialog tenantId={tenantId} banner={deleting} onClose={() => setDeleting(null)} />}
    </Card>
  );
}

function linkLabel(banner: AdminBanner, categories: Option[], items: Option[]): string {
  if (banner.linkType === "item") {
    const item = items.find((i) => i.id === banner.linkId);
    return item ? `“${banner.buttonText}” opens ${item.name}` : `“${banner.buttonText}” opens an item that was removed`;
  }
  if (banner.linkType === "category") {
    const category = categories.find((c) => c.id === banner.linkId);
    return category ? `“${banner.buttonText}” goes to ${category.name}` : `“${banner.buttonText}” goes to a category that was removed`;
  }
  return "No button";
}

function useCommand(tenantId: string, bannerId: string) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (command: BannerCommand, then?: () => void, before?: () => void) =>
    startTransition(async () => {
      before?.();
      const result = await bannerCommandAction(tenantId, bannerId, command);
      setError(result.error ?? null);
      if (!result.error) {
        then?.();
        router.refresh();
      }
    });
  return { pending, error, run };
}

function BannerListRow({ tenantId, banner, first, last, linkLabel, onEdit, onDelete }: {
  tenantId: string; banner: BannerRow; first: boolean; last: boolean; linkLabel: string;
  onEdit: () => void; onDelete: () => void;
}) {
  const { pending, error, run } = useCommand(tenantId, banner.id);
  // The switch moves at once; it goes back if the change fails.
  const [active, setActive] = useOptimistic(banner.active);
  const title = banner.headline ?? "Banner without a headline";
  return (
    <li className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {banner.url ? (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link
          <img src={banner.url} alt="" className="aspect-[2/1] w-24 shrink-0 rounded-md bg-subtle object-cover" />
        ) : (
          <div className="flex aspect-[2/1] w-24 shrink-0 items-center justify-center rounded-md bg-subtle text-muted">
            <ImageIcon />
          </div>
        )}
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 font-medium">
            <span className="truncate">{title}</span>
            {!active && <Badge tone="neutral">Off</Badge>}
          </p>
          <p className="truncate text-sm text-muted">{linkLabel}</p>
          {error && <p role="alert" className="text-xs font-medium text-danger">{error}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <CheckboxField
          label="Show"
          checked={active}
          disabled={pending}
          onChange={(e) => {
            const on = e.target.checked;
            run(on ? "on" : "off", undefined, () => setActive(on));
          }}
          aria-label={`Show banner ${title}`}
        />
        <Button size="sm" variant="ghost" disabled={pending || first} onClick={() => run("up")} aria-label={`Move banner ${title} up`}>
          <ChevronUpIcon />
        </Button>
        <Button size="sm" variant="ghost" disabled={pending || last} onClick={() => run("down")} aria-label={`Move banner ${title} down`}>
          <ChevronDownIcon />
        </Button>
        <Button size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit banner ${title}`}>
          <PencilIcon /> <span className="hidden sm:inline">Edit</span>
        </Button>
        <Button size="sm" variant="ghost" onClick={onDelete} aria-label={`Delete banner ${title}`}>
          <TrashIcon />
        </Button>
      </div>
    </li>
  );
}

function BannerDialog({ tenantId, banner, categories, items, onClose }: {
  tenantId: string; banner: BannerRow | null; categories: Option[]; items: Option[]; onClose: () => void;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<BannerFormState, FormData>(
    saveBannerAction.bind(null, tenantId, banner?.id ?? null), {});
  const [uploading, setUploading] = useState(false);
  const [image, setImage] = useState<UploadedImage>(banner?.url ? { assetId: banner.imageAssetId, url: banner.url } : null);
  const [headline, setHeadline] = useState(banner?.headline ?? "");
  const [body, setBody] = useState(banner?.body ?? "");
  const [linkType, setLinkType] = useState<BannerLinkType>(banner?.linkType ?? "none");
  const [itemId, setItemId] = useState(banner?.linkType === "item" ? banner.linkId ?? "" : "");
  const [categoryId, setCategoryId] = useState(banner?.linkType === "category" ? banner.linkId ?? "" : "");
  const [buttonText, setButtonText] = useState(banner?.buttonText ?? "");
  const [active, setActive] = useState(banner?.active ?? true);
  const fields = state.fields ?? {};
  const shownFields = ["imageAssetId", "headline", "body", "buttonText", "linkType", "linkId"];
  const formError = state.error && !shownFields.some((f) => fields[f]) ? fields.form ?? state.error : null;

  useEffect(() => {
    if (state.savedAt) {
      onClose();
      router.refresh();
    }
  }, [state.savedAt, onClose, router]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={banner ? "Edit banner" : "Add banner"}
      description="Shows at the top of your storefront as soon as you save it."
      className="max-w-xl"
    >
      <form action={formAction} noValidate className="space-y-4">
        {formError && <Alert tone="danger" role="alert">{formError}</Alert>}
        <ImageUploadField
          name="imageAssetId"
          initial={image}
          start={(file) => startLogoUploadAction(tenantId, file)}
          finish={(assetId) => finishLogoUploadAction(tenantId, assetId)}
          noun="banner photo"
          alt="Banner photo"
          preview="wide"
          hint={`A wide photo of the deal or dish, at least ${MIN_WIDTH} pixels across. You'll crop it to a banner. Keep important parts away from the edges.`}
          crop={BANNER_CROP}
          error={fields.imageAssetId}
          onBusyChange={setUploading}
          onChange={setImage}
        />
        <Field
          label="Headline"
          name="headline"
          placeholder="Midnight deal"
          maxLength={MAX_HEADLINE}
          aside={`${headline.length}/${MAX_HEADLINE}`}
          hint="Optional. Shown large on the photo."
          value={headline}
          onChange={(e) => setHeadline(e.target.value)}
          error={fields.headline}
        />
        <Field
          label="Text"
          name="body"
          placeholder="2 shawarmas and a drink for Rs 900"
          maxLength={MAX_BODY}
          aside={`${body.length}/${MAX_BODY}`}
          hint="Optional. One short line under the headline."
          value={body}
          onChange={(e) => setBody(e.target.value)}
          error={fields.body}
        />
        <SelectField
          label="Button"
          name="linkType"
          value={linkType}
          onChange={(e) => setLinkType(e.target.value as BannerLinkType)}
          error={fields.linkType}
        >
          <option value="none">No button</option>
          <option value="item">Opens a menu item</option>
          <option value="category">Goes to a category</option>
        </SelectField>
        {linkType === "item" && (
          <SelectField label="Menu item" name="linkItemId" value={itemId} onChange={(e) => setItemId(e.target.value)} error={fields.linkId}>
            <option value="">Choose an item</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </SelectField>
        )}
        {linkType === "category" && (
          <SelectField label="Category" name="linkCategoryId" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} error={fields.linkId}>
            <option value="">Choose a category</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </SelectField>
        )}
        {linkType !== "none" && (
          <Field
            label="Button text"
            name="buttonText"
            placeholder="Order now"
            maxLength={MAX_BUTTON}
            aside={`${buttonText.length}/${MAX_BUTTON}`}
            value={buttonText}
            onChange={(e) => setButtonText(e.target.value)}
            error={fields.buttonText}
          />
        )}
        <CheckboxField
          label="Show on the storefront"
          name="active"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          hint="Switch it off to keep it for later."
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending || uploading}>
            {pending && <SpinnerIcon />} {banner ? "Save banner" : "Add banner"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteDialog({ tenantId, banner, onClose }: { tenantId: string; banner: BannerRow; onClose: () => void }) {
  const { pending, error, run } = useCommand(tenantId, banner.id);
  return (
    <Dialog open onClose={onClose} title="Delete this banner?" description="It disappears from your storefront straight away. This can't be undone.">
      {error && <Alert tone="danger" role="alert">{error}</Alert>}
      <div className="flex justify-end gap-2 pt-4">
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
        <Button type="button" variant="danger" disabled={pending} onClick={() => run("delete", onClose)}>
          {pending && <SpinnerIcon />} Delete banner
        </Button>
      </div>
    </Dialog>
  );
}

"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  FONTS, LIMITS, MIN_COVER_WIDTH, MIN_TEXT_CONTRAST, RADII, TEMPLATES, contrastRatio, isHexColor, type Theme,
} from "@repo/core/branding-theme";
import { Alert, Badge, Button, Card, CardHeader, ColorField, Field, SelectField, SpinnerIcon } from "@/components/ui";
import { ImageUploadField, type UploadedImage } from "../../../../_components/image-upload-field";
import type { CropOptions } from "../../../../_components/image-cropper";
import {
  finishLogoUploadAction, publishBrandingAction, saveBrandingAction, startLogoUploadAction, type BrandingFormState,
} from "../actions";
import { BrandPreview } from "./brand-preview";

type Values = Omit<Theme, "schemaVersion">;
const COLORS = ["primaryColor", "secondaryColor", "backgroundColor"] as const;

const toValues = (t: Theme): Values => ({
  brandName: t.brandName, tagline: t.tagline, template: t.template, primaryColor: t.primaryColor,
  secondaryColor: t.secondaryColor, backgroundColor: t.backgroundColor, font: t.font, radius: t.radius,
});

type Images = { logoId: string | null; coverId: string | null };
const sameDraft = (a: Values, aImages: Images, b: Values, bImages: Images) =>
  aImages.logoId === bImages.logoId && aImages.coverId === bImages.coverId
  && (Object.keys(a) as (keyof Values)[]).every((k) => a[k] === b[k]);

const LOGO_CROP: CropOptions = {
  shapes: [{ label: "Any shape", ratio: null }, { label: "Square", ratio: 1 }, { label: "Wide", ratio: 3 }],
  minWidth: 64, minHeight: 64, maxOutput: 800, format: "png",
};
const COVER_CROP: CropOptions = {
  shapes: [{ label: "Banner", ratio: 2 }], minWidth: MIN_COVER_WIDTH, minHeight: MIN_COVER_WIDTH / 2, maxOutput: 1600, format: "jpeg",
};

/** Edit the branding draft with a live preview, then publish it. */
export function BrandingForm({ tenantId, draft, revision: initialRevision, logo, cover, published, hasUnpublishedChanges }: {
  tenantId: string;
  draft: Theme;
  revision: number;
  logo: UploadedImage;
  cover: UploadedImage;
  /** When the current published version went live, or null if never. */
  published: { at: string } | null;
  hasUnpublishedChanges: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<BrandingFormState>({});
  const [saving, startSave] = useTransition();
  const [publishing, startPublish] = useTransition();
  const [publishError, setPublishError] = useState<string | null>(null);
  const [justPublished, setJustPublished] = useState(false);

  const initial = toValues(draft);
  const [values, setValues] = useState<Values>(initial);
  const [saved, setSaved] = useState<{ values: Values; images: Images }>({
    values: initial, images: { logoId: logo?.assetId ?? null, coverId: cover?.assetId ?? null },
  });
  const [revision, setRevision] = useState(initialRevision);
  const [image, setImage] = useState<UploadedImage>(logo);
  const [coverImage, setCoverImage] = useState<UploadedImage>(cover);
  const [logoBusy, setLogoBusy] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const uploading = logoBusy || coverBusy;

  const set = <K extends keyof Values>(key: K, value: Values[K]) => {
    setValues((v) => ({ ...v, [key]: value }));
    clearError(key);
  };
  // An edited field drops its old error; the server checks again on the next save.
  const clearError = (key: string) =>
    setState((s) => {
      if (!s.fields?.[key]) return s;
      const { [key]: _gone, ...rest } = s.fields;
      void _gone;
      return { ...s, fields: rest };
    });
  const images: Images = { logoId: image?.assetId ?? null, coverId: coverImage?.assetId ?? null };
  const dirty = !sameDraft(values, images, saved.values, saved.images);

  // Submitted by hand, not through <form action>: React resets a form after its action, which
  // changes what a controlled <select> shows (see components/ui/README.md, "Forms").
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const snapshot = { values, images };
    setJustPublished(false);
    startSave(async () => {
      const result = await saveBrandingAction(tenantId, {}, data);
      setState(result);
      if (result.savedRevision) {
        // Remember what was saved and its revision, then reload the publishing status.
        setRevision(result.savedRevision);
        setSaved(snapshot);
        router.refresh();
      }
    });
  };

  const publish = () =>
    startPublish(async () => {
      setPublishError(null);
      const result = await publishBrandingAction(tenantId, revision);
      if (result.error) return setPublishError(result.error);
      setJustPublished(true);
      router.refresh();
    });

  // The preview keeps the last valid colour while one is being typed.
  const preview: Theme = { schemaVersion: 1, ...values };
  for (const key of COLORS) if (!isHexColor(values[key])) preview[key] = saved.values[key];
  const ratio = isHexColor(values.secondaryColor) && isHexColor(values.backgroundColor)
    ? contrastRatio(values.secondaryColor, values.backgroundColor) : null;
  const fields = state.fields ?? {};
  const unpublished = dirty || hasUnpublishedChanges;

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <form onSubmit={submit} noValidate className="space-y-6">
        <input type="hidden" name="revision" value={revision} />
        {state.error && !state.fields && <Alert tone="danger" role="alert">{state.error}</Alert>}
        {Object.keys(fields).length > 0 && <Alert tone="danger" role="alert">Check the highlighted fields.</Alert>}

        <Card>
          <CardHeader title="Name, logo and cover" description="How customers see your business." />
          <div className="space-y-5 p-5">
            <Field
              label="Business name"
              name="brandName"
              value={values.brandName}
              maxLength={LIMITS.brandName}
              onChange={(e) => set("brandName", e.target.value)}
              error={fields.brandName}
            />
            <Field
              label="Tagline"
              hint="Optional. A short line under your name."
              name="tagline"
              value={values.tagline}
              maxLength={LIMITS.tagline}
              onChange={(e) => set("tagline", e.target.value)}
              error={fields.tagline}
            />
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink">Logo</p>
              <ImageUploadField
                name="logoAssetId"
                initial={logo}
                start={(file) => startLogoUploadAction(tenantId, file)}
                finish={(assetId) => finishLogoUploadAction(tenantId, assetId)}
                noun="logo"
                alt="Logo"
                fit="contain"
                hint="JPEG, PNG or WebP, at least 64 × 64 pixels. You can crop it before it uploads. A PNG with a see-through background looks best."
                crop={LOGO_CROP}
                error={fields.logo}
                onBusyChange={setLogoBusy}
                onChange={(next) => {
                  setImage(next);
                  clearError("logo");
                }}
              />
            </div>
            <div>
              <p className="mb-1.5 text-sm font-medium text-ink">Cover photo</p>
              <ImageUploadField
                name="coverAssetId"
                initial={cover}
                start={(file) => startLogoUploadAction(tenantId, file)}
                finish={(assetId) => finishLogoUploadAction(tenantId, assetId)}
                noun="cover photo"
                alt="Cover photo"
                preview="wide"
                hint={`Optional. The big banner at the top of your storefront: your food, your shop or your team. At least ${MIN_COVER_WIDTH} pixels wide; you'll crop it to a banner. Without one, the banner uses your colours.`}
                crop={COVER_CROP}
                error={fields.cover}
                onBusyChange={setCoverBusy}
                onChange={(next) => {
                  setCoverImage(next);
                  clearError("cover");
                }}
              />
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Colours" description="Type a colour code or use the picker." />
          <div className="grid gap-5 p-5 sm:grid-cols-3">
            <ColorField
              label="Main colour"
              hint="Buttons and highlights."
              name="primaryColor"
              value={values.primaryColor}
              onValueChange={(v) => set("primaryColor", v)}
              error={fields.primaryColor}
            />
            <ColorField
              label="Text colour"
              hint={ratio === null ? "Headings, text and the top bar." : `${ratio.toFixed(1)}:1 on the background${ratio >= MIN_TEXT_CONTRAST ? " (easy to read)" : ` (needs ${MIN_TEXT_CONTRAST}:1)`}`}
              name="secondaryColor"
              value={values.secondaryColor}
              onValueChange={(v) => set("secondaryColor", v)}
              error={fields.secondaryColor}
            />
            <ColorField
              label="Background colour"
              hint="The page behind everything."
              name="backgroundColor"
              value={values.backgroundColor}
              onValueChange={(v) => set("backgroundColor", v)}
              error={fields.backgroundColor}
            />
          </div>
        </Card>

        <Card>
          <CardHeader title="Style" />
          <div className="grid gap-5 p-5 sm:grid-cols-3">
            <SelectField label="Font" name="font" value={values.font} onChange={(e) => set("font", e.target.value as Values["font"])} error={fields.font}>
              {Object.entries(FONTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </SelectField>
            <SelectField label="Corners" name="radius" value={values.radius} onChange={(e) => set("radius", e.target.value as Values["radius"])} error={fields.radius}>
              {Object.entries(RADII).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </SelectField>
            <SelectField
              label="Template"
              name="template"
              value={values.template}
              onChange={(e) => set("template", e.target.value as Values["template"])}
              error={fields.template}
              hint="More templates later."
            >
              {Object.entries(TEMPLATES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </SelectField>
          </div>
        </Card>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={saving || uploading || !dirty}>
            {saving && <SpinnerIcon />} Save draft
          </Button>
          <p className="text-sm text-ink-muted" role="status">
            {saving ? "Saving…" : dirty ? "You have unsaved changes." : state.savedAt ? "Draft saved." : ""}
          </p>
        </div>
      </form>

      <aside className="space-y-4 lg:sticky lg:top-6" aria-label="Preview and publishing">
        <BrandPreview theme={preview} logoUrl={image?.url ?? null} coverUrl={coverImage?.url ?? null} />
        <Card>
          <div className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-semibold text-ink">Published version</p>
              {unpublished ? (
                <Badge tone="warning" dot>{published ? "Unpublished changes" : "Not published"}</Badge>
              ) : (
                <Badge tone="success" dot>Up to date</Badge>
              )}
            </div>
            <p className="text-sm text-ink-muted">
              {published ? `Last published ${published.at}.` : "Nothing published yet."} Customers see the published version once your storefront is open.
            </p>
            {publishError && <Alert tone="danger" role="alert">{publishError}</Alert>}
            {justPublished && !unpublished && <Alert tone="success" role="status">Branding published.</Alert>}
            <Button variant="secondary" block onClick={publish} disabled={publishing || dirty || !hasUnpublishedChanges || revision === 0}>
              {publishing && <SpinnerIcon />} Publish branding
            </Button>
            {dirty && <p className="text-xs text-ink-faint">Save the draft first, then publish it.</p>}
          </div>
        </Card>
      </aside>
    </div>
  );
}

"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Alert, ArchiveIcon, Button, CheckboxField, ChevronDownIcon, ChevronUpIcon, Dialog, Field, PencilIcon, PlusIcon, SpinnerIcon,
} from "@/components/ui";
import { ImageUploadField, type UploadedImage } from "../../../_components/image-upload-field";
import {
  archiveCategoryAction, finishPhotoUploadAction, moveCategoryAction, moveItemAction, saveCategoryAction, setAvailabilityAction,
  startPhotoUploadAction, type ActionResult, type CategoryFormState,
} from "./actions";

/** Runs a quick action, refreshes the page when it worked, and keeps its error to show. */
function useQuickAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = (action: () => Promise<ActionResult>) =>
    startTransition(async () => {
      const result = await action();
      setError(result.error ?? null);
      if (!result.error) router.refresh();
    });
  return { pending, error, run };
}

function InlineError({ message }: { message: string | null }) {
  if (!message) return null;
  return <p role="alert" className="text-xs font-medium text-danger">{message}</p>;
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

type CategoryValues = { id: string; name: string; published: boolean };

/** "Add category" (no category) or an edit button for one category; both open the same dialog. */
export function CategoryDialogButton({ tenantId, category, photo = null, primary }: {
  tenantId: string; category?: CategoryValues;
  /** The category's current photo with a short-lived view link, or null. */
  photo?: UploadedImage;
  primary?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {category ? (
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)} aria-label={`Edit category ${category.name}`}>
          <PencilIcon /> <span className="hidden sm:inline">Edit</span>
        </Button>
      ) : (
        <Button size={primary ? "md" : "sm"} variant={primary ? "primary" : "secondary"} onClick={() => setOpen(true)}>
          <PlusIcon /> Add category
        </Button>
      )}
      {open && <CategoryDialog tenantId={tenantId} category={category} photo={photo} onClose={() => setOpen(false)} />}
    </>
  );
}

function CategoryDialog({ tenantId, category, photo, onClose }: {
  tenantId: string; category?: CategoryValues; photo: UploadedImage; onClose: () => void;
}) {
  const [uploading, setUploading] = useState(false);
  const router = useRouter();
  const [state, formAction, pending] = useActionState<CategoryFormState, FormData>(
    saveCategoryAction.bind(null, tenantId, category?.id ?? null), {});
  const values = state.values ?? { name: category?.name ?? "", published: category?.published ?? true };

  useEffect(() => {
    if (state.done) {
      onClose();
      router.refresh();
    }
  }, [state.done, onClose, router]);

  return (
    <Dialog
      open
      onClose={onClose}
      title={category ? "Edit category" : "Add category"}
      description="Categories group your menu, for example Burgers, Sides or Drinks."
    >
      {/* key: React resets a form after its action runs; remounting with the kept values restores them. */}
      <form key={JSON.stringify(state.values ?? null)} action={formAction} className="space-y-4">
        {state.error && !state.fields && <Alert tone="danger" role="alert">{state.error}</Alert>}
        <Field label="Name" name="name" defaultValue={values.name} error={state.fields?.name} maxLength={100} required autoFocus />
        <CheckboxField
          label="Show on the menu"
          name="published"
          defaultChecked={values.published}
          hint="Hidden categories and their items aren't shown to customers."
        />
        {/* A failed save keeps the chosen photo only when it's the one the dialog opened with. */}
        <ImageUploadField
          name="imageAssetId"
          initial={state.values && state.values.imageAssetId !== photo?.assetId ? null : photo}
          start={(file) => startPhotoUploadAction(tenantId, file)}
          finish={(assetId) => finishPhotoUploadAction(tenantId, assetId)}
          noun="photo"
          alt="Category photo"
          hint="Optional. Shown on the storefront's category tiles. You'll crop it to a square."
          crop={{ shapes: [{ label: "Square", ratio: 1 }], minWidth: 200, minHeight: 200, maxOutput: 1200, format: "jpeg" }}
          error={state.fields?.imageAssetId}
          onBusyChange={setUploading}
        />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={pending || uploading}>
            {pending && <SpinnerIcon />}
            {pending ? "Saving…" : category ? "Save category" : "Add category"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

export function ArchiveCategoryButton({ tenantId, category, itemCount }: {
  tenantId: string; category: { id: string; name: string }; itemCount: number;
}) {
  const [open, setOpen] = useState(false);
  const { pending, error, run } = useQuickAction();
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} aria-label={`Archive category ${category.name}`}>
        <ArchiveIcon /> <span className="hidden sm:inline">Archive</span>
      </Button>
      {open && (
        <Dialog
          open
          onClose={() => setOpen(false)}
          title={`Archive ${category.name}?`}
          description={
            itemCount > 0
              ? `This category still has ${itemCount} ${itemCount === 1 ? "item" : "items"}. Move them to another category or archive them first.`
              : "It disappears from the menu and from this page. Nothing is deleted."
          }
        >
          <div className="space-y-4">
            <InlineError message={error} />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>{itemCount > 0 ? "Close" : "Cancel"}</Button>
              {itemCount === 0 && (
                <Button variant="danger" disabled={pending} onClick={() => run(() => archiveCategoryAction(tenantId, category.id))}>
                  {pending && <SpinnerIcon />}
                  {pending ? "Archiving…" : "Archive category"}
                </Button>
              )}
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Shared: move up / down
// ---------------------------------------------------------------------------

export function MoveButtons({ tenantId, kind, id, name, first, last }: {
  tenantId: string; kind: "category" | "item"; id: string; name: string; first: boolean; last: boolean;
}) {
  const { pending, error, run } = useQuickAction();
  const move = (direction: "up" | "down") =>
    run(() => (kind === "category" ? moveCategoryAction : moveItemAction)(tenantId, id, direction));
  return (
    <span className="inline-flex items-center gap-0.5">
      <Button size="sm" variant="ghost" className="px-1.5" disabled={first || pending} onClick={() => move("up")} aria-label={`Move ${name} up`}>
        <ChevronUpIcon />
      </Button>
      <Button size="sm" variant="ghost" className="px-1.5" disabled={last || pending} onClick={() => move("down")} aria-label={`Move ${name} down`}>
        <ChevronDownIcon />
      </Button>
      <InlineError message={error} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

/** The quick sold-out switch for busy service: one click, no form. */
export function AvailabilityButton({ tenantId, itemId, name, available }: {
  tenantId: string; itemId: string; name: string; available: boolean;
}) {
  const { pending, error, run } = useQuickAction();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button
        size="sm"
        variant="secondary"
        disabled={pending}
        aria-label={available ? `Mark ${name} sold out` : `Mark ${name} available`}
        onClick={() => run(() => setAvailabilityAction(tenantId, itemId, !available))}
      >
        {pending && <SpinnerIcon />}
        {available ? "Sold out" : "Available"}
      </Button>
      <InlineError message={error} />
    </span>
  );
}

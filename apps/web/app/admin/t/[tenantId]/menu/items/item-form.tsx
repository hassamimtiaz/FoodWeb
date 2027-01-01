"use client";

import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AdminMenuEntry, CategoryOption } from "@repo/core";
import { BADGES, BADGE_LABELS, MAX_BADGES, type Badge } from "@repo/core/menu-rules";
import { formatMoney, minorToInput, parseMoney, parseMoneyDelta } from "@repo/core/money";
import {
  Alert, ArchiveIcon, Button, Card, CardHeader, CheckboxField, ChevronDownIcon, ChevronUpIcon, Dialog, Field, PlusIcon,
  SelectField, SpinnerIcon, TextAreaField, XIcon, buttonStyles, cn,
} from "@/components/ui";
import { archiveItemAction, saveItemAction, type ItemFormState } from "../actions";
import { PhotoField, type PhotoValue } from "./photo-field";

const MAX_SIZES = 20;

/** An option group the item can offer, with its rule in words ("Optional, up to 3"). */
export type GroupChoice = { id: string; name: string; rule: string };

type SizeRow = { key: string; id?: string; name: string; price: string; enabled: boolean };

/** Add or edit one item with its sizes. Inputs are controlled, so typed values survive a failed save. */
export function ItemForm({ tenantId, item, photo, categories, groups, defaultCategoryId, currency }: {
  tenantId: string;
  item: AdminMenuEntry | null;
  /** The item's current photo with a short-lived view link, or null. */
  photo: PhotoValue;
  categories: CategoryOption[];
  groups: GroupChoice[];
  defaultCategoryId?: string;
  currency: string;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<ItemFormState, FormData>(
    saveItemAction.bind(null, tenantId, item?.id ?? null), {});
  const [, startSubmit] = useTransition();
  // Submitted by hand, not through <form action>: React resets a form after its action runs,
  // and that reset changes a <select>'s shown value even when it's controlled, so a second
  // save could silently send a different category.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startSubmit(() => formAction(data));
  };

  const [name, setName] = useState(item?.name ?? "");
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? defaultCategoryId ?? categories[0]?.id ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [basePrice, setBasePrice] = useState(item ? minorToInput(item.basePriceMinor) : "");
  const [published, setPublished] = useState(item?.published ?? true);
  const [available, setAvailable] = useState(item?.available ?? true);
  const [featured, setFeatured] = useState(item?.featured ?? false);
  const [badges, setBadges] = useState<Badge[]>(item?.badges ?? []);
  const [sizes, setSizes] = useState<SizeRow[]>(() =>
    (item?.variants ?? []).map((v) => ({
      key: v.id, id: v.id, name: v.name, price: minorToInput(v.priceDeltaMinor), enabled: v.enabled,
    })),
  );
  const formRef = useRef<HTMLFormElement>(null);
  const [groupIds, setGroupIds] = useState<string[]>(() => (item?.modifierGroups ?? []).map((g) => g.id));
  const [groupToAdd, setGroupToAdd] = useState("");
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (state.redirectTo) {
      router.push(state.redirectTo);
      router.refresh();
    }
  }, [state.redirectTo, router]);
  const update = (key: string, patch: Partial<SizeRow>) =>
    setSizes((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addSize = () => {
    const row = sizes.length;
    // Render the new row now, then move focus to its name (keyboard and screen-reader users).
    flushSync(() => setSizes((rows) => [...rows, { key: crypto.randomUUID(), name: "", price: "0", enabled: true }]));
    formRef.current?.querySelector<HTMLInputElement>(`[name="variants.${row}.name"]`)?.focus();
  };

  const base = parseMoney(basePrice);
  const finalPrice = (price: string) => {
    const delta = parseMoneyDelta(price || "0");
    if (base === null || delta === null) return "—";
    const total = base + delta;
    return total < 0 ? "Below zero" : formatMoney(total, currency);
  };
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const unusedGroups = groups.filter((g) => !groupIds.includes(g.id));
  const moveGroup = (i: number, by: -1 | 1) =>
    setGroupIds((ids) => {
      const next = [...ids];
      [next[i], next[i + by]] = [next[i + by]!, next[i]!];
      return next;
    });
  const errors = state.fields ?? {};
  const menuHref = `/t/${tenantId}/menu`;

  return (
    <form ref={formRef} onSubmit={submit} className="space-y-6">
      {state.error && <Alert tone="danger" role="alert">{state.error}</Alert>}

      <Card>
        <CardHeader title="Details" />
        <div className="grid gap-5 p-5 sm:grid-cols-2">
          <Field
            label="Name" name="name" value={name} onChange={(e) => setName(e.target.value)}
            error={errors.name} maxLength={100} required autoFocus={!item} className="sm:col-span-2"
          />
          <SelectField
            label="Category" name="categoryId" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}
            error={errors.categoryId} required
          >
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </SelectField>
          <Field
            label="Price" name="basePrice" value={basePrice} onChange={(e) => setBasePrice(e.target.value)}
            error={errors.basePrice} inputMode="decimal" placeholder="0" suffix={currency} required
            hint={sizes.length > 0 ? "The starting price. Each size below adds to it or takes away from it." : undefined}
          />
          <TextAreaField
            label="Description (optional)" name="description" value={description} onChange={(e) => setDescription(e.target.value)}
            error={errors.description} maxLength={500} className="sm:col-span-2"
            hint="Shown to customers under the item name."
          />
        </div>
      </Card>

      <Card>
        <CardHeader title="Photo" description="Optional. Shown to customers next to the item." />
        <div className="p-5">
          <PhotoField tenantId={tenantId} initial={photo} error={errors.imageAssetId} onBusyChange={setUploading} />
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Sizes"
          description="Optional. For example Small, Medium and Large, or 1, 3 and 5 pieces."
        />
        <div className="space-y-3 p-5">
          {errors.variants && <Alert tone="danger" role="alert">{errors.variants}</Alert>}
          {sizes.length === 0 ? (
            <p className="text-sm text-ink-muted">This item has one price. Add sizes if customers choose between them.</p>
          ) : (
            <ol className="space-y-3">
              {sizes.map((row, i) => (
                <li key={row.key} className="grid items-start gap-3 rounded-control border border-line p-3 sm:grid-cols-[1fr_10rem_7rem_auto_auto]">
                  {row.id && <input type="hidden" name={`variants.${i}.id`} value={row.id} />}
                  <Field
                    label={`Size ${i + 1} name`} name={`variants.${i}.name`} value={row.name}
                    onChange={(e) => update(row.key, { name: e.target.value })}
                    error={errors[`variants.${i}.name`]} maxLength={60} placeholder="e.g. Large" required
                  />
                  <Field
                    label="Price change" name={`variants.${i}.price`} value={row.price}
                    onChange={(e) => update(row.key, { price: e.target.value })}
                    error={errors[`variants.${i}.price`]} inputMode="decimal" suffix={currency}
                  />
                  <div>
                    <span className="mb-1.5 block text-sm font-medium text-ink">Customer pays</span>
                    <span className="flex h-10 items-center text-sm tabular-nums text-ink-muted" aria-live="polite">
                      {finalPrice(row.price)}
                    </span>
                  </div>
                  <CheckboxField
                    label="Offered" name={`variants.${i}.enabled`} checked={row.enabled}
                    onChange={(e) => update(row.key, { enabled: e.target.checked })} className="sm:mt-8"
                  />
                  <Button
                    variant="ghost" size="sm" className="justify-self-end sm:mt-7"
                    onClick={() => setSizes((rows) => rows.filter((r) => r.key !== row.key))}
                    aria-label={`Remove size ${row.name || i + 1}`}
                  >
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ol>
          )}
          <Button variant="secondary" size="sm" onClick={addSize} disabled={sizes.length >= MAX_SIZES}>
            <PlusIcon /> Add size
          </Button>
        </div>
      </Card>

      <Card>
        <CardHeader
          title="Options"
          description="Optional. Choices such as dips or add-ons, shown to customers in this order."
        />
        <div className="space-y-3 p-5">
          {errors.modifierGroupIds && <Alert tone="danger" role="alert">{errors.modifierGroupIds}</Alert>}
          {groupIds.length === 0 ? (
            <p className="text-sm text-ink-muted">No option groups on this item.</p>
          ) : (
            <ol className="divide-y divide-line rounded-control border border-line">
              {groupIds.map((id, i) => {
                const g = groupById.get(id);
                if (!g) return null;
                return (
                  <li key={id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <input type="hidden" name="modifierGroupIds" value={id} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">{g.name}</p>
                      <p className="text-xs text-ink-faint">{g.rule}</p>
                    </div>
                    <span className="flex shrink-0 items-center gap-0.5">
                      <Button size="sm" variant="ghost" className="px-1.5" disabled={i === 0} onClick={() => moveGroup(i, -1)} aria-label={`Move ${g.name} up`}>
                        <ChevronUpIcon />
                      </Button>
                      <Button size="sm" variant="ghost" className="px-1.5" disabled={i === groupIds.length - 1} onClick={() => moveGroup(i, 1)} aria-label={`Move ${g.name} down`}>
                        <ChevronDownIcon />
                      </Button>
                      <Button size="sm" variant="ghost" className="px-1.5" onClick={() => setGroupIds((ids) => ids.filter((x) => x !== id))} aria-label={`Remove ${g.name} from this item`}>
                        <XIcon />
                      </Button>
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
          {groups.length === 0 ? (
            <p className="text-sm text-ink-muted">
              You have no option groups yet. <Link href={`/t/${tenantId}/menu/options/new`} className="font-medium text-accent hover:underline">Create one</Link>, then add it here.
            </p>
          ) : unusedGroups.length > 0 && (
            <div className="flex flex-wrap items-end gap-2">
              {/* No name: this picker isn't submitted, only the list above is. */}
              <SelectField label="Add an option group" value={groupToAdd} onChange={(e) => setGroupToAdd(e.target.value)} className="min-w-56 flex-1">
                <option value="">Choose a group…</option>
                {unusedGroups.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.rule})</option>)}
              </SelectField>
              <Button
                variant="secondary"
                disabled={!groupToAdd}
                onClick={() => {
                  setGroupIds((ids) => [...ids, groupToAdd]);
                  setGroupToAdd("");
                }}
              >
                <PlusIcon /> Add
              </Button>
            </div>
          )}
        </div>
      </Card>

      <Card>
        <CardHeader title="On the menu" />
        <div className="space-y-4 p-5">
          <CheckboxField
            label="Published" name="published" checked={published} onChange={(e) => setPublished(e.target.checked)}
            hint="Customers can see this item. Leave unticked to keep it as a draft."
          />
          <CheckboxField
            label="Available to order" name="available" checked={available} onChange={(e) => setAvailable(e.target.checked)}
            hint="Untick when it's sold out. It stays on the menu, marked as unavailable."
          />
        </div>
      </Card>

      <Card>
        <CardHeader title="On the storefront" description="How this item stands out to customers." />
        <div className="space-y-5 p-5">
          <CheckboxField
            label="Featured" name="featured" checked={featured} onChange={(e) => setFeatured(e.target.checked)}
            hint="Shown in Best sellers at the top of your storefront."
          />
          <fieldset aria-describedby="badges-hint">
            <legend className="text-sm font-medium text-ink">Badges</legend>
            <p id="badges-hint" className="mt-0.5 text-sm text-ink-muted">
              Up to {MAX_BADGES}. Items with the Deal badge also show in Deals.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {BADGES.map((b) => {
                const on = badges.includes(b);
                const full = !on && badges.length >= MAX_BADGES;
                return (
                  <label
                    key={b}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-medium transition-colors",
                      on ? "border-accent bg-accent-soft text-accent-soft-fg" : "border-line hover:bg-hover",
                      full && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <input
                      type="checkbox" name="badges" value={b} checked={on} disabled={full} className="size-4 accent-accent"
                      onChange={() => setBadges((list) => (on ? list.filter((x) => x !== b) : [...list, b]))}
                    />
                    {BADGE_LABELS[b]}
                  </label>
                );
              })}
            </div>
            {errors.badges && <p role="alert" className="mt-2 text-sm font-medium text-danger">{errors.badges}</p>}
          </fieldset>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>{item && <ArchiveItemButton tenantId={tenantId} item={item} />}</div>
        <div className="flex gap-2">
          <Link href={menuHref} className={buttonStyles({ variant: "ghost" })}>Cancel</Link>
          <Button type="submit" disabled={pending || uploading}>
            {pending && <SpinnerIcon />}
            {pending ? "Saving…" : item ? "Save changes" : "Add item"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function ArchiveItemButton({ tenantId, item }: { tenantId: string; item: AdminMenuEntry }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const archive = () =>
    startTransition(async () => {
      const result = await archiveItemAction(tenantId, item.id);
      if (result.error) return setError(result.error);
      router.push(result.redirectTo!);
      router.refresh();
    });
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        <ArchiveIcon /> Archive item
      </Button>
      {open && (
        <Dialog
          open
          onClose={() => setOpen(false)}
          title={`Archive ${item.name}?`}
          description="It disappears from the menu and from this page. Nothing is deleted, and its web address isn't reused."
        >
          <div className="space-y-4">
            {error && <Alert tone="danger" role="alert">{error}</Alert>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant="danger" disabled={pending} onClick={archive}>
                {pending && <SpinnerIcon />}
                {pending ? "Archiving…" : "Archive item"}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

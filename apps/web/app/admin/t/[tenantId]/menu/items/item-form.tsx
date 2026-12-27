"use client";

import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AdminMenuEntry, CategoryOption } from "@repo/core";
import { formatMoney, minorToInput, parseMoney, parseMoneyDelta } from "@repo/core/money";
import {
  Alert, ArchiveIcon, Button, Card, CardHeader, CheckboxField, Dialog, Field, PlusIcon, SelectField, SpinnerIcon,
  TextAreaField, XIcon, buttonStyles,
} from "@/components/ui";
import { archiveItemAction, saveItemAction, type ItemFormState } from "../actions";

const MAX_SIZES = 20;

type SizeRow = { key: string; id?: string; name: string; price: string; enabled: boolean };

/** Add or edit one item with its sizes. Inputs are controlled, so typed values survive a failed save. */
export function ItemForm({ tenantId, item, categories, defaultCategoryId, currency }: {
  tenantId: string;
  item: AdminMenuEntry | null;
  categories: CategoryOption[];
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
  const [sizes, setSizes] = useState<SizeRow[]>(() =>
    (item?.variants ?? []).map((v) => ({
      key: v.id, id: v.id, name: v.name, price: minorToInput(v.priceDeltaMinor), enabled: v.enabled,
    })),
  );
  const formRef = useRef<HTMLFormElement>(null);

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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>{item && <ArchiveItemButton tenantId={tenantId} item={item} />}</div>
        <div className="flex gap-2">
          <Link href={menuHref} className={buttonStyles({ variant: "ghost" })}>Cancel</Link>
          <Button type="submit" disabled={pending}>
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

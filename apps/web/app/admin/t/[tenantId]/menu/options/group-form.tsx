"use client";

import { useActionState, useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { flushSync } from "react-dom";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AdminModifierGroup } from "@repo/core";
import { minorToInput } from "@repo/core/money";
import { describeSelectionRule } from "@repo/core/menu-rules";
import {
  Alert, ArchiveIcon, Button, Card, CardHeader, CheckboxField, Dialog, Field, PlusIcon, SpinnerIcon, XIcon, buttonStyles,
} from "@/components/ui";
import { archiveGroupAction, saveGroupAction, type GroupFormState } from "../actions";

const MAX_OPTIONS = 30;

type OptionRow = { key: string; id?: string; name: string; price: string; enabled: boolean };

/**
 * Add or edit an option group with its options. Controlled inputs, submitted by hand (not
 * <form action>), so React's form reset after an action never changes what's shown.
 */
export function GroupForm({ tenantId, group, currency }: { tenantId: string; group: AdminModifierGroup | null; currency: string }) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState<GroupFormState, FormData>(
    saveGroupAction.bind(null, tenantId, group?.id ?? null), {});
  const [, startSubmit] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);

  const [name, setName] = useState(group?.name ?? "");
  const [min, setMin] = useState(String(group?.minSelections ?? 0));
  const [max, setMax] = useState(String(group?.maxSelections ?? 1));
  const [options, setOptions] = useState<OptionRow[]>(() =>
    group
      ? group.options.map((o) => ({ key: o.id, id: o.id, name: o.name, price: minorToInput(o.priceDeltaMinor), enabled: o.enabled }))
      : [{ key: "first", name: "", price: "0", enabled: true }],
  );

  useEffect(() => {
    if (state.redirectTo) {
      router.push(state.redirectTo);
      router.refresh();
    }
  }, [state.redirectTo, router]);

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startSubmit(() => formAction(data));
  };
  const update = (key: string, patch: Partial<OptionRow>) =>
    setOptions((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const addOption = () => {
    const row = options.length;
    flushSync(() => setOptions((rows) => [...rows, { key: crypto.randomUUID(), name: "", price: "0", enabled: true }]));
    formRef.current?.querySelector<HTMLInputElement>(`[name="options.${row}.name"]`)?.focus();
  };

  const [minN, maxN] = [Number(min), Number(max)];
  const rule = /^\d+$/.test(min) && /^\d+$/.test(max) && maxN >= 1 && minN <= maxN ? describeSelectionRule(minN, maxN) : null;
  const errors = state.fields ?? {};
  const listHref = `/t/${tenantId}/menu/options`;

  return (
    <form ref={formRef} onSubmit={submit} className="space-y-6">
      {state.error && <Alert tone="danger" role="alert">{state.error}</Alert>}

      <Card>
        <CardHeader title="Group" />
        <div className="grid gap-5 p-5 sm:grid-cols-2">
          <Field
            label="Name" name="name" value={name} onChange={(e) => setName(e.target.value)} error={errors.name}
            maxLength={60} required autoFocus={!group} className="sm:col-span-2"
            hint="Customers see this above the choices, for example Dips, Add-ons or Choose your sauce."
          />
          <Field
            label="Customers must choose at least" name="minSelections" value={min} onChange={(e) => setMin(e.target.value)}
            error={errors.minSelections} inputMode="numeric" required hint="0 makes the group optional."
          />
          <Field
            label="Customers can choose up to" name="maxSelections" value={max} onChange={(e) => setMax(e.target.value)}
            error={errors.maxSelections} inputMode="numeric" required hint="Each option can be picked once."
          />
          <p className="text-sm text-ink-muted sm:col-span-2" aria-live="polite">
            Rule: <span className="font-medium text-ink">{rule ?? "—"}</span>
          </p>
        </div>
      </Card>

      <Card>
        <CardHeader title="Options" description="What customers choose from. An extra price is added to the item's price." />
        <div className="space-y-3 p-5">
          {errors.options && <Alert tone="danger" role="alert">{errors.options}</Alert>}
          <ol className="space-y-3">
            {options.map((row, i) => (
              <li key={row.key} className="grid items-start gap-3 rounded-control border border-line p-3 sm:grid-cols-[1fr_10rem_auto_auto]">
                {row.id && <input type="hidden" name={`options.${i}.id`} value={row.id} />}
                <Field
                  label={`Option ${i + 1} name`} name={`options.${i}.name`} value={row.name}
                  onChange={(e) => update(row.key, { name: e.target.value })}
                  error={errors[`options.${i}.name`]} maxLength={60} placeholder="e.g. Garlic mayo" required
                />
                <Field
                  label="Extra price" name={`options.${i}.price`} value={row.price}
                  onChange={(e) => update(row.key, { price: e.target.value })}
                  error={errors[`options.${i}.price`]} inputMode="decimal" suffix={currency}
                />
                <CheckboxField
                  label="Offered" name={`options.${i}.enabled`} checked={row.enabled}
                  onChange={(e) => update(row.key, { enabled: e.target.checked })} className="sm:mt-8"
                />
                <Button
                  variant="ghost" size="sm" className="justify-self-end sm:mt-7" disabled={options.length === 1}
                  onClick={() => setOptions((rows) => rows.filter((r) => r.key !== row.key))}
                  aria-label={`Remove option ${row.name || i + 1}`}
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ol>
          <Button variant="secondary" size="sm" onClick={addOption} disabled={options.length >= MAX_OPTIONS}>
            <PlusIcon /> Add option
          </Button>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>{group && <ArchiveGroupButton tenantId={tenantId} group={group} />}</div>
        <div className="flex gap-2">
          <Link href={listHref} className={buttonStyles({ variant: "ghost" })}>Cancel</Link>
          <Button type="submit" disabled={pending}>
            {pending && <SpinnerIcon />}
            {pending ? "Saving…" : group ? "Save changes" : "Add group"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function ArchiveGroupButton({ tenantId, group }: { tenantId: string; group: AdminModifierGroup }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const archive = () =>
    startTransition(async () => {
      const result = await archiveGroupAction(tenantId, group.id);
      if (result.error) return setError(result.error);
      router.push(result.redirectTo!);
      router.refresh();
    });
  const used = group.itemCount;
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        <ArchiveIcon /> Archive group
      </Button>
      {open && (
        <Dialog
          open
          onClose={() => setOpen(false)}
          title={`Archive ${group.name}?`}
          description={
            used > 0
              ? `It's removed from the ${used} ${used === 1 ? "item" : "items"} that offer it. Nothing is deleted.`
              : "It disappears from this list. Nothing is deleted."
          }
        >
          <div className="space-y-4">
            {error && <Alert tone="danger" role="alert">{error}</Alert>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant="danger" disabled={pending} onClick={archive}>
                {pending && <SpinnerIcon />}
                {pending ? "Archiving…" : "Archive group"}
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

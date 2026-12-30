"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Alert, ArchiveIcon, Button, Card, CardHeader, Dialog, Field, SpinnerIcon } from "@/components/ui";
import { archiveIngredientAction, renameIngredientAction, type FormState } from "../actions";

/** Rename, archive and restore. Owners, admins, inventory and branch managers only. */
export function ManageIngredient({ tenantId, ingredientId, name, archived }: {
  tenantId: string; ingredientId: string; name: string; archived: boolean;
}) {
  const router = useRouter();
  const [value, setValue] = useState(name);
  const [state, setState] = useState<FormState>({});
  const [saving, startSave] = useTransition();
  const [archiving, startArchive] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const rename = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    startSave(async () => {
      const result = await renameIngredientAction(tenantId, ingredientId, {}, data);
      setState(result);
      if (result.savedAt) router.refresh();
    });
  };

  const toggle = (next: boolean) =>
    startArchive(async () => {
      setError(null);
      const result = await archiveIngredientAction(tenantId, ingredientId, next);
      if (result.error || result.fields?.form) return setError(result.fields?.form || result.error!);
      setConfirm(false);
      router.refresh();
    });

  return (
    <Card>
      <CardHeader title="Ingredient details" />
      <form onSubmit={rename} noValidate className="space-y-4 px-5 pb-5">
        {state.error && !state.fields && <Alert tone="danger" role="alert">{state.error}</Alert>}
        {state.savedAt && <Alert tone="success" role="status">Name saved.</Alert>}
        <Field label="Name" name="name" maxLength={80} value={value} error={state.fields?.name}
          onChange={(e) => { setValue(e.target.value); setState({}); }} />
        <div className="flex flex-wrap justify-between gap-3">
          {archived ? (
            <Button type="button" variant="secondary" disabled={archiving} onClick={() => toggle(false)}>
              {archiving && <SpinnerIcon />} Restore ingredient
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => setConfirm(true)}><ArchiveIcon /> Archive</Button>
          )}
          <Button type="submit" variant="secondary" disabled={saving || value.trim() === name}>{saving && <SpinnerIcon />} Save name</Button>
        </div>
        {error && <Alert tone="danger" role="alert">{error}</Alert>}
      </form>
      <Dialog open={confirm} onClose={() => setConfirm(false)} title={`Archive ${name}?`}
        description="It leaves the stock list and takes no new entries. Its history is kept, and you can restore it later.">
        {error && <Alert tone="danger" role="alert" className="mb-4">{error}</Alert>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(false)}>Keep it</Button>
          <Button variant="danger" disabled={archiving} onClick={() => toggle(true)}>{archiving && <SpinnerIcon />} Archive ingredient</Button>
        </div>
      </Dialog>
    </Card>
  );
}

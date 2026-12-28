"use client";

import { useActionState, useState } from "react";
import type { NotificationSettings } from "@repo/core";
import { Alert, Button, Card, CardHeader, CheckboxField, Field, SpinnerIcon } from "@/components/ui";
import { saveNotificationsAction, type NotificationsFormState } from "../actions";

const SLOTS = 3;

/** Alert addresses and the customer email switch. Inputs are controlled so typed values survive a failed save. */
export function NotificationsForm({ tenantId, settings }: { tenantId: string; settings: NotificationSettings }) {
  const [state, formAction, pending] = useActionState<NotificationsFormState, FormData>(saveNotificationsAction.bind(null, tenantId), {});
  const [emails, setEmails] = useState(() => Array.from({ length: SLOTS }, (_, i) => settings.orderAlertEmails[i] ?? ""));
  const [customers, setCustomers] = useState(settings.customerEmailsEnabled);
  const error = state.fields?.orderAlertEmails;

  return (
    <form action={formAction} noValidate className="space-y-6">
      {state.error && <Alert tone="danger" role="alert">{state.error}</Alert>}
      {state.savedAt && !pending && <Alert tone="success" role="status">Notification settings saved.</Alert>}
      <Card>
        <CardHeader title="New order alerts" description="Each new order is emailed to these addresses, with a link to it in the admin." />
        <fieldset className="space-y-4 p-5" aria-describedby={error ? "alert-emails-error" : "alert-emails-hint"}>
          <legend className="sr-only">Order alert addresses</legend>
          {emails.map((value, i) => (
            <Field key={i} label={`Alert address ${i + 1}`} name="orderAlertEmail" type="email" autoComplete="off"
              placeholder={i === 0 ? "orders@example.com" : "Optional"} value={value}
              aria-invalid={error ? true : undefined}
              onChange={(e) => setEmails((all) => all.map((v, j) => (j === i ? e.target.value : v)))} />
          ))}
          {error
            ? <p id="alert-emails-error" className="text-sm text-danger">{error}</p>
            : <p id="alert-emails-hint" className="text-xs text-ink-faint">
                The email lists the items and total. Customer names, phone numbers and addresses stay in the admin.
              </p>}
        </fieldset>
      </Card>
      <Card>
        <CardHeader title="Customer emails" />
        <div className="p-5">
          <CheckboxField name="customerEmails" checked={customers} onChange={(e) => setCustomers(e.target.checked)}
            label="Email customers about their order"
            hint="Only customers who give an email at checkout: order received, accepted, ready or on its way, turned down and cancelled. Each email has a link to follow the order." />
        </div>
      </Card>
      <Button type="submit" disabled={pending}>{pending && <SpinnerIcon />} Save notification settings</Button>
    </form>
  );
}

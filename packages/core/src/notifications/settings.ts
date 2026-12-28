// Notification settings and delivery problems (spec 14.2 "surface errors to admin", 14.3).
// Part of the business settings, so `branding.manage` (owner, admin) reads and changes them,
// like the contact details.
import { z } from "zod";
import { UUID, parse, type Db } from "../catalog/common";
import { emailSchema } from "../business/contact";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import { requirePermission, type TenantContext } from "../identity/access";

export type NotificationSettings = { orderAlertEmails: string[]; customerEmailsEnabled: boolean; timezone: string };
export type NotificationSettingsInput = { orderAlertEmails: string[]; customerEmailsEnabled: boolean };
export type DeliveryProblem = {
  id: string;
  orderId: string | null;
  orderNumber: number | null;
  recipient: "staff" | "customer";
  maskedAddress: string;
  template: string;
  error: string | null;
  attempts: number;
  at: Date;
};

export const MAX_ALERT_EMAILS = 3;
const ALERT_FIELD = "orderAlertEmails";

const schema = z.object({
  orderAlertEmails: z.array(z.string().max(300)).max(20),
  customerEmailsEnabled: z.boolean(),
});

function manage<T>(router: DeploymentRouter, ctx: TenantContext, work: (db: Db) => Promise<T>) {
  requirePermission(ctx, "branding.manage");
  return tenantTransaction(router.poolFor(ctx), ctx, work);
}

export async function getNotificationSettings(router: DeploymentRouter, ctx: TenantContext): Promise<NotificationSettings> {
  const row = await manage(router, ctx, async (db) =>
    (await db.query("select order_alert_emails, customer_emails_enabled, timezone from app.business_settings where tenant_id = $1", [ctx.tenantId])).rows[0]);
  if (!row) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
  return { orderAlertEmails: row.order_alert_emails, customerEmailsEnabled: row.customer_emails_enabled, timezone: row.timezone };
}

/** Up to three alert addresses (blanks dropped, repeats merged) and the customer email switch. */
export async function saveNotificationSettings(
  router: DeploymentRouter, ctx: TenantContext, input: NotificationSettingsInput,
): Promise<Omit<NotificationSettings, "timezone">> {
  requirePermission(ctx, "branding.manage");
  const v = parse(schema, input);
  const emails: string[] = [];
  for (const raw of v.orderAlertEmails) {
    const checked = emailSchema.safeParse(raw);
    if (!checked.success) {
      throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", { [ALERT_FIELD]: `"${raw.trim().slice(0, 60)}" isn't an email address.` });
    }
    if (checked.data && !emails.includes(checked.data)) emails.push(checked.data);
  }
  if (emails.length > MAX_ALERT_EMAILS) {
    throw new AppError("VALIDATION_FAILED", "Check the highlighted fields.", { [ALERT_FIELD]: `Add at most ${MAX_ALERT_EMAILS} addresses.` });
  }
  const updated = await manage(router, ctx, async (db) =>
    (await db.query(
      `update app.business_settings set order_alert_emails = $2, customer_emails_enabled = $3, updated_at = now()
        where tenant_id = $1`,
      [ctx.tenantId, emails, v.customerEmailsEnabled])).rowCount);
  if (!updated) throw new AppError("TENANT_UNAVAILABLE", "This business isn't fully set up yet.");
  return { orderAlertEmails: emails, customerEmailsEnabled: v.customerEmailsEnabled };
}

/** Emails given up on in the last 7 days, newest first. */
export async function listDeliveryProblems(router: DeploymentRouter, ctx: TenantContext): Promise<DeliveryProblem[]> {
  return manage(router, ctx, async (db) =>
    (await db.query(
      `select d.id, d.order_id, o.order_number::float8 as order_number, d.recipient_key, d.recipient_masked, d.template,
              d.last_error_redacted, d.attempts, d.updated_at
         from app.notification_deliveries d
         left join app.orders o on o.tenant_id = d.tenant_id and o.id = d.order_id
        where d.tenant_id = $1 and d.state = 'failed' and d.updated_at > now() - interval '7 days'
        order by d.updated_at desc limit 50`,
      [ctx.tenantId])).rows.map((r) => ({
      id: r.id,
      orderId: r.order_id,
      orderNumber: r.order_number,
      recipient: r.recipient_key === "customer" ? "customer" as const : "staff" as const,
      maskedAddress: r.recipient_masked,
      template: r.template,
      error: r.last_error_redacted,
      attempts: r.attempts,
      at: r.updated_at,
    })));
}

/**
 * Sends a failed email again: the delivery goes back to pending and its event is due now with
 * a fresh set of tries. An event a worker is busy with is left alone (it will be picked up
 * once that worker finishes or its lease runs out). Returns the business to run the worker for.
 */
export async function retryDelivery(router: DeploymentRouter, ctx: TenantContext, deliveryId: string): Promise<void> {
  requirePermission(ctx, "branding.manage");
  const notFound = new AppError("NOT_FOUND", "That email isn't in the list any more. Reload the page.");
  if (typeof deliveryId !== "string" || !UUID.test(deliveryId)) throw notFound;
  await manage(router, ctx, async (db) => {
    const { rows: [d] } = await db.query<{ event_id: string }>(
      `update app.notification_deliveries set state = 'pending', last_error_redacted = null, updated_at = now()
        where tenant_id = $1 and id = $2 and state = 'failed' returning event_id`,
      [ctx.tenantId, deliveryId]);
    if (!d) throw notFound;
    await db.query(
      `update app.outbox_events
          set state = 'pending', attempts = 0, available_at = now(), lease_until = null, last_error_redacted = null
        where tenant_id = $1 and id = $2 and state <> 'processing'`,
      [ctx.tenantId, d.event_id]);
  });
}

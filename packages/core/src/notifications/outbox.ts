// Outbox worker (spec 14.2; M4 WORK-001). Business changes write events in the same
// transaction; this sends what they call for, at least once:
//
//   1. claim due events for one business (FOR UPDATE SKIP LOCKED, 2-minute lease) and commit;
//   2. outside any transaction, send each email that hasn't been sent yet;
//   3. mark the event done, retry it later with growing waits, or give it up ("dead").
//
// One notification_deliveries row per email: a repeat run never sends a sent email again, and
// its id is the provider's idempotency key, so a retry after a timeout doesn't send twice.
// Rows keep only a partly hidden address; the real one is read from the order or the settings
// at send time. Runs as app_runtime one business at a time (ADR-022); businesses are listed
// from the registry for this deployment.
import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import type { Db } from "../catalog/common";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { TRACKING_DAYS } from "../orders/checkout";
import { isUndeliverableAddress, type EmailMessage, type Mailer, type SendResult } from "./mailer";
import {
  MAX_ATTEMPTS, customerOrderEmail, maskEmail, retryDelayMs, staffOrderEmail, type CustomerTemplate, type OrderEmailData,
} from "./order-emails";

export type OutboxDeps = {
  platform: pg.Pool;
  router: DeploymentRouter;
  deploymentId: string;
  /** null: email isn't set up here; deliveries are recorded as skipped. */
  mailer: Mailer | null;
  /** Canonical admin origin; storefront links use its scheme and port. */
  adminUrl: string;
};
export type OutboxRunOptions = { tenantId?: string; limit?: number; random?: () => number };
export type OutboxRunResult = { tenants: number; claimed: number; done: number; retried: number; dead: number };

type Business = { id: string; name: string; deploymentId: string };
type Event = { id: string; type: string; payload: Record<string, unknown>; attempts: number };
type Recipient = { key: string; masked: string; template: string; address: string; kind: "staff" | "customer" };
type Outgoing = { deliveryId: string; message: EmailMessage | null; skip?: string };

const LEASE = "2 minutes";
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_SET_UP = "Email isn't set up on this server.";

/** Runs one pass over this deployment's businesses (or one of them). Safe to run in parallel. */
export async function runOutbox(deps: OutboxDeps, options: OutboxRunOptions = {}): Promise<OutboxRunResult> {
  const tenantId = options.tenantId && UUID.test(options.tenantId) ? options.tenantId : null;
  if (options.tenantId && !tenantId) return { tenants: 0, claimed: 0, done: 0, retried: 0, dead: 0 };
  const { rows } = await deps.platform.query<{ id: string; name: string; deployment_id: string }>(
    `select id, name, deployment_id from platform.tenants
      where deployment_id = $1 and status in ('active', 'suspended') and ($2::uuid is null or id = $2)
      order by id`,
    [deps.deploymentId, tenantId]);
  const result: OutboxRunResult = { tenants: rows.length, claimed: 0, done: 0, retried: 0, dead: 0 };
  for (const r of rows) {
    const business = { id: r.id, name: r.name, deploymentId: r.deployment_id };
    const events = await claim(deps, business, options.limit ?? 20);
    result.claimed += events.length;
    if (!events.length) continue;
    const storefront = await storefrontOrigin(deps, business.id);
    for (const event of events) {
      const outcome = await processEvent(deps, business, storefront, event, options.random);
      result[outcome] += 1;
    }
  }
  return result;
}

const pool = (deps: OutboxDeps, b: Business) => deps.router.poolFor({ deploymentId: b.deploymentId });

async function claim(deps: OutboxDeps, b: Business, limit: number): Promise<Event[]> {
  return tenantTransaction(pool(deps, b), { tenantId: b.id }, async (db) =>
    (await db.query<Event>(
      `update app.outbox_events e
          set state = 'processing', attempts = e.attempts + 1, lease_until = now() + interval '${LEASE}'
        where e.tenant_id = $1 and e.id in (
          select id from app.outbox_events
           where tenant_id = $1
             and ((state = 'pending' and available_at <= now()) or (state = 'processing' and lease_until < now()))
           order by available_at, created_at
           limit $2
           for update skip locked)
        returning e.id, e.type, e.payload, e.attempts`,
      [b.id, Math.min(Math.max(limit, 1), 100)])).rows);
}

/** The storefront's origin: its main active domain, on the admin URL's scheme and port. */
async function storefrontOrigin(deps: OutboxDeps, tenantId: string): Promise<string | null> {
  const { rows } = await deps.platform.query<{ hostname: string }>(
    `select hostname from platform.tenant_domains where tenant_id = $1 and status = 'active'
      order by is_primary desc, type = 'platform_subdomain' desc, hostname limit 1`, [tenantId]);
  if (!rows[0]) return null;
  const admin = new URL(deps.adminUrl);
  return `${admin.protocol}//${rows[0].hostname}${admin.port ? `:${admin.port}` : ""}`;
}

/** Which emails an event calls for. Payment and unknown events call for none. */
function plan(event: Event): { orderId: string; staff: boolean; customer: CustomerTemplate | "order_ready" | null } | null {
  const orderId = typeof event.payload.orderId === "string" && UUID.test(event.payload.orderId) ? event.payload.orderId : null;
  if (!orderId) return null;
  if (event.type === "order.placed") return { orderId, staff: true, customer: "order_placed" };
  if (event.type !== "order.status_changed") return null;
  const to: Record<string, CustomerTemplate> = {
    accepted: "order_accepted", ready: "order_ready", out_for_delivery: "order_out_for_delivery",
    rejected: "order_rejected", cancelled: "order_cancelled",
  };
  const template = to[String(event.payload.to)];
  return template ? { orderId, staff: false, customer: template } : null;
}

type Outcome = "done" | "retried" | "dead";

async function processEvent(deps: OutboxDeps, b: Business, storefront: string | null, event: Event, random?: () => number): Promise<Outcome> {
  const wanted = plan(event);
  if (!wanted) return finish(deps, b, event, [], random);
  let outgoing: Outgoing[];
  try {
    outgoing = await prepare(deps, b, storefront, event, wanted);
  } catch {
    return finish(deps, b, event, [], random, "Couldn't prepare the emails.");
  }
  const results: { deliveryId: string; result: SendResult | { skipped: string } }[] = [];
  for (const o of outgoing) {
    if (o.skip || !o.message) results.push({ deliveryId: o.deliveryId, result: { skipped: o.skip ?? NOT_SET_UP } });
    else if (!deps.mailer) results.push({ deliveryId: o.deliveryId, result: { skipped: NOT_SET_UP } });
    else results.push({ deliveryId: o.deliveryId, result: await deps.mailer.send(o.message) });
  }
  return finish(deps, b, event, results, random);
}

/**
 * Records a row for every recipient (the first time only), then builds the messages for the rows still to
 * send. Customer emails get a new tracking code with the order's original expiry: codes are
 * stored only as hashes, so the customer's own can't be reused.
 */
async function prepare(
  deps: OutboxDeps, b: Business, storefront: string | null, event: Event,
  wanted: NonNullable<ReturnType<typeof plan>>,
): Promise<Outgoing[]> {
  return tenantTransaction(pool(deps, b), { tenantId: b.id }, async (db) => {
    const data = await loadOrder(db, b, wanted.orderId);
    if (!data) return [];
    const { order, settings } = data;

    const recipients: Recipient[] = [];
    if (wanted.staff) {
      for (const address of settings.alertEmails) {
        recipients.push({ key: `staff:${sha256(address).slice(0, 16)}`, masked: maskEmail(address), template: "staff_new_order", address, kind: "staff" });
      }
    }
    const customerTemplate = wanted.customer === "order_ready" && order.fulfillment !== "pickup" ? null : wanted.customer;
    if (customerTemplate && settings.customerEmails && order.customerEmail) {
      recipients.push({ key: "customer", masked: maskEmail(order.customerEmail), template: customerTemplate, address: order.customerEmail, kind: "customer" });
    }
    // Recipients are fixed the first time an event is handled: a retry later doesn't email an
    // address added to the settings since the order came in.
    const { rows: [seen] } = await db.query<{ any: boolean }>(
      "select exists (select 1 from app.notification_deliveries where tenant_id = $1 and event_id = $2) as any", [b.id, event.id]);
    for (const r of seen?.any ? [] : recipients) {
      await db.query(
        `insert into app.notification_deliveries (tenant_id, event_id, recipient_key, recipient_masked, template, order_id)
         values ($1, $2, $3, $4, $5, $6) on conflict (tenant_id, event_id, recipient_key) do nothing`,
        [b.id, event.id, r.key, r.masked, r.template, wanted.orderId]);
    }

    const pending = (await db.query<{ id: string; recipient_key: string; template: string }>(
      "select id, recipient_key, template from app.notification_deliveries where tenant_id = $1 and event_id = $2 and state = 'pending'",
      [b.id, event.id])).rows;
    const out: Outgoing[] = [];
    for (const row of pending) {
      const r = recipients.find((x) => x.key === row.recipient_key);
      if (!r) {
        const skip = row.recipient_key !== "customer" ? "No longer an order alert address."
          : !settings.customerEmails ? "Customer emails are switched off." : "This update doesn't email the customer.";
        out.push({ deliveryId: row.id, message: null, skip });
        continue;
      }
      if (isUndeliverableAddress(r.address)) {
        out.push({ deliveryId: row.id, message: null, skip: "Not sent: test address." });
        continue;
      }
      let content;
      if (r.kind === "staff") {
        content = staffOrderEmail(order.email, new URL(`/t/${b.id}/orders/${wanted.orderId}`, deps.adminUrl).toString());
      } else {
        if (!storefront) {
          out.push({ deliveryId: row.id, message: null, skip: "The storefront has no address yet." });
          continue;
        }
        const code = await issueEmailTrackingCode(db, b.id, wanted.orderId);
        content = customerOrderEmail(r.template as CustomerTemplate, order.email, `${storefront}/order#${code}`);
      }
      out.push({
        deliveryId: row.id,
        message: {
          to: r.address, ...content, idempotencyKey: `delivery-${row.id}`, fromName: order.email.brandName,
          replyTo: settings.contactEmail ?? undefined,
        },
      });
    }
    return out;
  });
}

async function loadOrder(db: Db, b: Business, orderId: string) {
  const { rows: [o] } = await db.query(
    `select o.order_number::float8 as order_number, o.fulfillment_type, o.currency,
            o.subtotal_minor::float8 as subtotal, o.delivery_minor::float8 as delivery, o.total_minor::float8 as total,
            o.customer_snapshot->>'email' as customer_email,
            coalesce(o.fulfillment_snapshot->>'branchName', br.name) as branch_name,
            s.order_alert_emails, s.customer_emails_enabled, s.contact_email, g.published_json->>'brandName' as brand_name
       from app.orders o
       join app.branches br on br.tenant_id = o.tenant_id and br.id = o.branch_id
       join app.business_settings s on s.tenant_id = o.tenant_id
       left join app.branding g on g.tenant_id = o.tenant_id
      where o.tenant_id = $1 and o.id = $2`,
    [b.id, orderId]);
  if (!o) return null;
  const items = (await db.query(
    `select i.name_snapshot, i.variant_snapshot, i.quantity, i.line_total_minor::float8 as line_total,
            coalesce(array_agg(m.name_snapshot order by m.group_name_snapshot, m.name_snapshot) filter (where m.id is not null), '{}') as options
       from app.order_items i
       left join app.order_item_modifiers m on m.tenant_id = i.tenant_id and m.order_item_id = i.id
      where i.tenant_id = $1 and i.order_id = $2
      group by i.tenant_id, i.id order by i.sort_order`,
    [b.id, orderId])).rows;
  const email: OrderEmailData = {
    brandName: o.brand_name || b.name,
    orderNumber: o.order_number,
    fulfillment: o.fulfillment_type,
    branchName: o.branch_name,
    items: items.map((i) => ({ name: i.name_snapshot, variantName: i.variant_snapshot, quantity: i.quantity, lineTotalMinor: i.line_total, options: i.options })),
    subtotalMinor: o.subtotal,
    deliveryFeeMinor: o.delivery,
    totalMinor: o.total,
    currency: o.currency,
  };
  return {
    order: { email, fulfillment: o.fulfillment_type as string, customerEmail: (o.customer_email as string | null) || null },
    settings: {
      alertEmails: (o.order_alert_emails as string[]) ?? [],
      customerEmails: o.customer_emails_enabled as boolean,
      contactEmail: (o.contact_email as string | null) || null,
    },
  };
}

async function issueEmailTrackingCode(db: Db, tenantId: string, orderId: string): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  await db.query(
    `insert into app.order_tracking_tokens (tenant_id, order_id, token_hash, expires_at)
     values ($1, $2, $3, coalesce(
       (select max(expires_at) from app.order_tracking_tokens where tenant_id = $1 and order_id = $2),
       now() + make_interval(days => $4)))`,
    [tenantId, orderId, sha256(code), TRACKING_DAYS]);
  return code;
}

/**
 * Saves each email's result and the event's next state. Only the claim that's still current
 * (same attempt, still processing) may finish the event, so a worker whose lease ran out and
 * was taken over can't overwrite the newer run.
 */
async function finish(
  deps: OutboxDeps, b: Business, event: Event,
  results: { deliveryId: string; result: SendResult | { skipped: string } }[],
  random?: () => number, prepareError?: string,
): Promise<Outcome> {
  return tenantTransaction(pool(deps, b), { tenantId: b.id }, async (db) => {
    let retryError: string | null = prepareError ?? null;
    for (const { deliveryId, result } of results) {
      if ("skipped" in result) {
        await setDelivery(db, b.id, deliveryId, "skipped", result.skipped);
      } else if (result.sent) {
        await db.query(
          `update app.notification_deliveries
              set state = 'sent', attempts = attempts + 1, provider_ref = $3, last_error_redacted = null, sent_at = now(), updated_at = now()
            where tenant_id = $1 and id = $2`,
          [b.id, deliveryId, result.id ?? null]);
      } else if (result.retryable) {
        retryError = result.reason;
        await setDelivery(db, b.id, deliveryId, "pending", result.reason);
      } else {
        await setDelivery(db, b.id, deliveryId, "failed", result.reason);
      }
    }

    // An email retried from the admin while this run was busy is still waiting: hand the
    // event back so the next run sends it.
    const { rows: [left] } = await db.query<{ n: number }>(
      "select count(*)::int as n from app.notification_deliveries where tenant_id = $1 and event_id = $2 and state = 'pending'",
      [b.id, event.id]);
    const waiting = !retryError && (left?.n ?? 0) > 0;

    let outcome: Outcome = "done";
    if (retryError && event.attempts >= MAX_ATTEMPTS) {
      outcome = "dead";
      await db.query(
        `update app.notification_deliveries set state = 'failed', updated_at = now()
          where tenant_id = $1 and event_id = $2 and state = 'pending'`, [b.id, event.id]);
    } else if (retryError || waiting) {
      outcome = "retried";
    }
    const delay = outcome === "retried" && !waiting ? retryDelayMs(event.attempts, random) : 0;
    const { rowCount } = await db.query(
      `update app.outbox_events
          set state = $4, lease_until = null, last_error_redacted = $5,
              available_at = case when $4 = 'pending' then now() + make_interval(secs => $6) else available_at end
        where tenant_id = $1 and id = $2 and state = 'processing' and attempts = $3`,
      [b.id, event.id, event.attempts, { done: "done", retried: "pending", dead: "dead" }[outcome],
        retryError?.slice(0, 500) ?? null, delay / 1000]);
    return rowCount ? outcome : "done";
  });
}

async function setDelivery(db: Db, tenantId: string, id: string, state: "pending" | "skipped" | "failed", error: string) {
  await db.query(
    `update app.notification_deliveries
        set state = $3, attempts = attempts + case when $3 = 'skipped' then 0 else 1 end,
            last_error_redacted = $4, updated_at = now()
      where tenant_id = $1 and id = $2`,
    [tenantId, id, state, error.slice(0, 500)]);
}

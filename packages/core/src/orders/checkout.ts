// Guest checkout (spec 11.2, 11.4; M4 ORD-001, ORD-002): price a cart for a storefront and
// place the order in one transaction, safe against double taps and retries. Works on the
// storefront's resolved site; nothing here trusts a tenant id from the browser.
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { Db } from "../catalog/common";
import { emailSchema, phoneSchema } from "../business/contact";
import { openState, type Closure, type Slot, type Weekday } from "../branches/schedule";
import { tenantTransaction } from "../db";
import type { DeploymentRouter } from "../deployments/router";
import { AppError } from "../errors";
import type { Site } from "../storefront/storefront";
import {
  MAX_LINES, priceCart, type BranchTerms, type CartLineInput, type CatalogItem, type Fulfillment, type Quote,
} from "./pricing";

/** How long a checkout's duplicate protection is promised (spec 11.4 step 7). */
export const IDEMPOTENCY_WINDOW_HOURS = 48;
/** How long a tracking link works. */
export const TRACKING_DAYS = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const uuid = z.string().regex(UUID, "Unknown item.");

const cartSchema = z.object({
  branchId: z.string().regex(UUID, "Choose a branch."),
  fulfillment: z.enum(["pickup", "delivery"], { error: "Choose pickup or delivery." }),
  lines: z.array(z.object({
    itemId: uuid,
    variantId: uuid.nullable().default(null),
    optionIds: z.array(uuid).max(50).default([]),
    quantity: z.number(),
  })).max(MAX_LINES, `An order can have at most ${MAX_LINES} different lines.`),
});

const text = (max: number, message: string) => z.string().trim().max(max, message);
// Line breaks are fine in an address or note; other control characters aren't.
const plain = (v: string) => !/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/.test(v);

const checkoutSchema = cartSchema.extend({
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{16,100}$/, "Refresh the page and try again."),
  quoteSignature: z.string().regex(/^[0-9a-f]{32}$/).optional(),
  customer: z.object({
    name: text(80, "Use at most 80 characters.").min(1, "Enter your name.").refine(plain, "Remove special characters."),
    phone: phoneSchema.refine((v) => v !== "", "Enter your phone number."),
    email: emailSchema.optional().default(""),
  }),
  address: text(300, "Use at most 300 characters.").refine(plain, "Remove special characters.").optional().default(""),
  note: text(300, "Use at most 300 characters.").refine(plain, "Remove special characters.").optional().default(""),
});

export type CartInput = { branchId: string; fulfillment: Fulfillment; lines: CartLineInput[] };
export type CheckoutInput = CartInput & {
  idempotencyKey: string;
  /** The quote the customer saw. A different one now means the price changed. */
  quoteSignature?: string;
  customer: { name: string; phone: string; email?: string };
  address?: string;
  note?: string;
};

export type OrderingState = { open: true } | { open: false; message: string };

export type PlacedOrder = {
  orderId: string;
  orderNumber: number;
  status: "placed";
  fulfillment: Fulfillment;
  totalMinor: number;
  currency: string;
  /** Shown to the customer once; only its hash is stored. */
  trackingToken: string;
  /** True when this request repeated one that had already placed the order. */
  replayed: boolean;
};

/** The price changed since the customer saw it: show the new quote and ask again (409). */
export class QuoteChangedError extends AppError {
  constructor(readonly quote: Quote) {
    super("QUOTE_CHANGED", "Prices or items in your cart changed. Check the new total and place your order again.");
  }
}

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const fields: Record<string, string> = {};
  for (const issue of r.error.issues) {
    const key = issue.path.join(".") || "form";
    fields[key] ??= issue.message;
  }
  throw new AppError("VALIDATION_FAILED", "Check your order details.", fields);
}

type BranchRow = BranchTerms & {
  name: string; active: boolean; orderingPaused: boolean; hours: Slot[]; closures: Closure[];
};

async function loadBranch(db: Db, tenantId: string, branchId: string): Promise<{ branch: BranchRow; currency: string; timeZone: string }> {
  const { rows: [b] } = await db.query(
    `select b.name, b.active, b.pickup_enabled, b.delivery_enabled, b.ordering_paused,
            b.delivery_fee_minor::float8 as delivery_fee, b.min_order_minor::float8 as min_order,
            s.currency, s.timezone
       from app.branches b join app.business_settings s on s.tenant_id = b.tenant_id
      where b.tenant_id = $1 and b.id = $2`,
    [tenantId, branchId]);
  if (!b || !b.active) throw new AppError("VALIDATION_FAILED", "Choose a branch.", { branchId: "This branch isn't taking orders." });
  const hours = (await db.query(
    `select weekday, opens_at::text as opens, closes_at::text as closes
       from app.branch_hours where tenant_id = $1 and branch_id = $2 order by weekday, opens_at`,
    [tenantId, branchId])).rows;
  const closures = (await db.query(
    `select starts_at, ends_at from app.branch_closures
      where tenant_id = $1 and branch_id = $2 and ends_at > now() order by starts_at`,
    [tenantId, branchId])).rows;
  return {
    currency: b.currency,
    timeZone: b.timezone,
    branch: {
      name: b.name, active: b.active, orderingPaused: b.ordering_paused,
      pickupEnabled: b.pickup_enabled, deliveryEnabled: b.delivery_enabled,
      deliveryFeeMinor: b.delivery_fee, minOrderMinor: b.min_order,
      hours: hours.map((h) => ({ weekday: h.weekday as Weekday, opens: h.opens.slice(0, 5), closes: h.closes.slice(0, 5) })),
      closures: closures.map((c) => ({ startsAt: c.starts_at, endsAt: c.ends_at })),
    },
  };
}

/** The menu rows a cart refers to, read inside the order's transaction. */
async function loadCatalog(db: Db, tenantId: string, itemIds: string[]): Promise<Map<string, CatalogItem>> {
  const ids = [...new Set(itemIds)];
  if (ids.length === 0) return new Map();
  const items = (await db.query(
    `select i.id, i.name, i.base_price_minor::float8 as base_price,
            (i.published and i.available and i.archived_at is null and c.published and c.archived_at is null) as orderable
       from app.menu_items i join app.categories c on c.tenant_id = i.tenant_id and c.id = i.category_id
      where i.tenant_id = $1 and i.id = any($2::uuid[])`,
    [tenantId, ids])).rows;
  const variants = (await db.query(
    `select item_id, id, name, price_delta_minor::float8 as delta from app.item_variants
      where tenant_id = $1 and item_id = any($2::uuid[]) and enabled and archived_at is null
      order by sort_order, name`,
    [tenantId, ids])).rows;
  const groups = (await db.query(
    `select l.item_id, g.id, g.name, g.min_selections, g.max_selections
       from app.item_modifier_groups l join app.modifier_groups g on g.tenant_id = l.tenant_id and g.id = l.group_id
      where l.tenant_id = $1 and l.item_id = any($2::uuid[]) and g.archived_at is null
      order by l.display_order, g.name`,
    [tenantId, ids])).rows;
  const groupIds = [...new Set(groups.map((g) => g.id as string))];
  const options = groupIds.length === 0 ? [] : (await db.query(
    `select group_id, id, name, price_delta_minor::float8 as delta from app.modifier_options
      where tenant_id = $1 and group_id = any($2::uuid[]) and enabled and archived_at is null
      order by sort_order, name`,
    [tenantId, groupIds])).rows;

  return new Map(items.map((i) => [i.id as string, {
    id: i.id, name: i.name, basePriceMinor: i.base_price, orderable: i.orderable,
    variants: variants.filter((v) => v.item_id === i.id).map((v) => ({ id: v.id, name: v.name, priceDeltaMinor: v.delta })),
    groups: groups.filter((g) => g.item_id === i.id).map((g) => ({
      id: g.id, name: g.name, minSelections: g.min_selections, maxSelections: g.max_selections,
      options: options.filter((o) => o.group_id === g.id).map((o) => ({ id: o.id, name: o.name, priceDeltaMinor: o.delta })),
    })),
  } satisfies CatalogItem]));
}

function orderingState(site: Site, branch: BranchRow, timeZone: string, now: Date): OrderingState {
  if (site.status !== "active") return { open: false, message: "This restaurant isn't taking orders online right now." };
  if (branch.orderingPaused) return { open: false, message: "This branch isn't taking online orders right now." };
  if (!openState(branch.hours, branch.closures, now, timeZone).open) return { open: false, message: "This branch is closed right now." };
  return { open: true };
}

async function quoteIn(db: Db, site: Site, cart: CartInput, now: Date) {
  const { branch, currency, timeZone } = await loadBranch(db, site.tenantId, cart.branchId);
  const catalog = await loadCatalog(db, site.tenantId, cart.lines.map((l) => l.itemId));
  const quote = priceCart({ lines: cart.lines, catalog, branch, fulfillment: cart.fulfillment, currency });
  return { quote, branch, ordering: orderingState(site, branch, timeZone, now) };
}

/** Prices a cart for the storefront, and says whether the branch takes orders now. */
export async function getQuote(
  router: DeploymentRouter, site: Site, input: unknown, now: Date = new Date(),
): Promise<{ quote: Quote; ordering: OrderingState }> {
  const cart = parse(cartSchema, input) as CartInput;
  const { quote, ordering } = await tenantTransaction(router.poolFor(site), site, (db) => quoteIn(db, site, cart, now));
  return { quote, ordering };
}

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

/** A new tracking code for an order; returns the code, stores only its hash. */
async function issueTrackingToken(db: Db, tenantId: string, orderId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  await db.query(
    `insert into app.order_tracking_tokens (tenant_id, order_id, token_hash, expires_at)
     values ($1, $2, $3, now() + make_interval(days => $4))`,
    [tenantId, orderId, sha256(token), TRACKING_DAYS]);
  return token;
}

/**
 * Places a guest order (spec 11.4). In one transaction: duplicate protection, re-pricing from
 * the menu, the open/paused check, the next order number, then the order with frozen item
 * copies, its first history row, a pending cash payment, a tracking code and an
 * `order.placed` outbox event. Repeating a request returns the same order with a fresh
 * tracking code; the same key with a different request is refused.
 */
export async function placeOrder(
  router: DeploymentRouter, site: Site, input: unknown, now: Date = new Date(),
): Promise<PlacedOrder> {
  const order = parse(checkoutSchema, input);
  if (order.fulfillment === "delivery" && order.address === "") {
    throw new AppError("VALIDATION_FAILED", "Check your order details.", { address: "Enter the delivery address." });
  }
  const { idempotencyKey, quoteSignature, ...request } = order;
  const requestHash = sha256(JSON.stringify({
    tenant: site.tenantId, scope: "checkout", ...request,
    lines: request.lines.map((l) => ({ ...l, optionIds: [...l.optionIds].sort() })),
  }));

  return tenantTransaction(router.poolFor(site), site, async (db) => {
    const tenantId = site.tenantId;
    // Waits for a concurrent first use of the same key to commit or roll back.
    const claimed = await db.query(
      `insert into app.order_idempotency_keys (tenant_id, scope, key, request_hash, expires_at)
       values ($1, 'checkout', $2, $3, now() + make_interval(hours => $4))
       on conflict do nothing returning key`,
      [tenantId, idempotencyKey, requestHash, IDEMPOTENCY_WINDOW_HOURS]);
    if (claimed.rowCount === 0) {
      const { rows: [prior] } = await db.query(
        "select request_hash, order_id, response from app.order_idempotency_keys where tenant_id = $1 and scope = 'checkout' and key = $2",
        [tenantId, idempotencyKey]);
      if (!prior || prior.request_hash !== requestHash || !prior.order_id) {
        throw new AppError("IDEMPOTENCY_CONFLICT", "This checkout was already used for a different order. Refresh the page and try again.");
      }
      const r = prior.response as Omit<PlacedOrder, "trackingToken" | "replayed">;
      return { ...r, trackingToken: await issueTrackingToken(db, tenantId, prior.order_id), replayed: true };
    }

    const { quote, branch, ordering } = await quoteIn(db, site, order, now);
    if (quoteSignature && quoteSignature !== quote.signature) throw new QuoteChangedError(quote);
    if (!ordering.open) throw new AppError("ORDERING_UNAVAILABLE", ordering.message);
    if (!quote.meetsMinimum) {
      throw new AppError("VALIDATION_FAILED", "Your order is below this branch's minimum.", { lines: "Add more to reach the minimum order." });
    }

    const { rows: [counter] } = await db.query<{ number: string }>(
      `insert into app.branch_order_counters (tenant_id, branch_id, next_number) values ($1, $2, 2)
       on conflict (tenant_id, branch_id) do update set next_number = app.branch_order_counters.next_number + 1
       returning next_number - 1 as number`,
      [tenantId, order.branchId]);
    const orderNumber = Number(counter!.number);

    const { rows: [created] } = await db.query<{ id: string }>(
      `insert into app.orders (tenant_id, branch_id, order_number, fulfillment_type, status, payment_status, currency,
                               subtotal_minor, delivery_minor, total_minor, customer_snapshot, fulfillment_snapshot)
       values ($1, $2, $3, $4, 'placed', 'unpaid', $5, $6, $7, $8, $9, $10) returning id`,
      [tenantId, order.branchId, orderNumber, order.fulfillment, quote.currency, quote.subtotalMinor, quote.deliveryMinor, quote.totalMinor,
        JSON.stringify({ name: order.customer.name, phone: order.customer.phone, email: order.customer.email || null }),
        JSON.stringify({ branchName: branch.name, address: order.fulfillment === "delivery" ? order.address : null, note: order.note || null })]);
    const orderId = created!.id;

    for (const [i, line] of quote.lines.entries()) {
      const { rows: [item] } = await db.query<{ id: string }>(
        `insert into app.order_items (tenant_id, order_id, menu_item_id, variant_id, name_snapshot, variant_snapshot,
                                      base_price_minor, unit_price_minor, quantity, line_total_minor, sort_order)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
        [tenantId, orderId, line.itemId, line.variantId, line.name, line.variantName, line.basePriceMinor, line.unitPriceMinor,
          line.quantity, line.lineTotalMinor, i]);
      for (const o of line.options) {
        await db.query(
          `insert into app.order_item_modifiers (tenant_id, order_item_id, option_id, group_name_snapshot, name_snapshot, price_delta_minor)
           values ($1, $2, $3, $4, $5, $6)`,
          [tenantId, item!.id, o.id, o.groupName, o.name, o.priceDeltaMinor]);
      }
    }
    await db.query(
      "insert into app.order_status_history (tenant_id, order_id, from_status, to_status) values ($1, $2, null, 'placed')",
      [tenantId, orderId]);
    await db.query(
      "insert into app.payments (tenant_id, order_id, method, amount_minor, currency) values ($1, $2, 'cash', $3, $4)",
      [tenantId, orderId, quote.totalMinor, quote.currency]);
    await db.query(
      `insert into app.outbox_events (tenant_id, type, aggregate_id, payload, dedupe_key)
       values ($1, 'order.placed', $2, $3, $4)`,
      [tenantId, orderId, JSON.stringify({ orderId, branchId: order.branchId, orderNumber }), `order.placed:${orderId}`]);

    const response = { orderId, orderNumber, status: "placed" as const, fulfillment: order.fulfillment, totalMinor: quote.totalMinor, currency: quote.currency };
    await db.query(
      "update app.order_idempotency_keys set order_id = $3, response = $4 where tenant_id = $1 and scope = 'checkout' and key = $2",
      [tenantId, idempotencyKey, orderId, JSON.stringify(response)]);
    return { ...response, trackingToken: await issueTrackingToken(db, tenantId, orderId), replayed: false };
  });
}

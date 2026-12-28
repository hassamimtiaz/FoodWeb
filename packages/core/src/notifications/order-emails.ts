// Order emails (spec 14.3): the staff alert for a new order and the customer's updates.
// Pure functions: the worker loads the data, these only build the text.
//
// Staff alerts carry no customer name, phone or address: emails get forwarded, and staff see
// those details after signing in. Customer emails never include the staff reason for turning
// an order down or cancelling it, as on the tracking page. Colours are fixed here because
// email clients can't read the design system's CSS variables.
import { formatMoney } from "../money";
import { escapeHtml } from "./mailer";

export type OrderEmailItem = { name: string; variantName: string | null; quantity: number; lineTotalMinor: number; options: string[] };
export type OrderEmailData = {
  brandName: string;
  orderNumber: number;
  fulfillment: "pickup" | "delivery";
  branchName: string;
  items: OrderEmailItem[];
  subtotalMinor: number;
  deliveryFeeMinor: number;
  totalMinor: number;
  currency: string;
};

export const CUSTOMER_TEMPLATES = [
  "order_placed", "order_accepted", "order_ready", "order_out_for_delivery", "order_rejected", "order_cancelled",
] as const;
export type CustomerTemplate = (typeof CUSTOMER_TEMPLATES)[number];
export type EmailContent = { subject: string; html: string; text: string };

/** Customer copy per template: subject line, heading, and one sentence. */
const CUSTOMER_COPY: Record<CustomerTemplate, (d: OrderEmailData) => { subject: string; heading: string; body: string }> = {
  order_placed: (d) => ({
    subject: `Order #${d.orderNumber} received`,
    heading: "We've got your order",
    body: `${d.brandName} has received your order and will confirm it shortly. You pay cash on ${d.fulfillment === "pickup" ? "pickup" : "delivery"}.`,
  }),
  order_accepted: (d) => ({
    subject: `Order #${d.orderNumber} accepted`,
    heading: "Your order is accepted",
    body: `${d.brandName} has accepted your order and will start preparing it soon.`,
  }),
  order_ready: (d) => ({
    subject: `Order #${d.orderNumber} is ready for pickup`,
    heading: "Ready for pickup",
    body: `Your order is ready. Collect it from ${d.branchName}.`,
  }),
  order_out_for_delivery: (d) => ({
    subject: `Order #${d.orderNumber} is on its way`,
    heading: "On its way",
    body: `Your order has left ${d.branchName} and is on its way to you.`,
  }),
  order_rejected: (d) => ({
    subject: `Order #${d.orderNumber} couldn't be accepted`,
    heading: "Your order couldn't be accepted",
    body: `Sorry, ${d.brandName} couldn't accept your order this time. You haven't been charged.`,
  }),
  order_cancelled: (d) => ({
    subject: `Order #${d.orderNumber} was cancelled`,
    heading: "Your order was cancelled",
    body: `${d.brandName} has cancelled your order. Contact them if you have any questions.`,
  }),
};

const money = (minor: number, d: OrderEmailData) => formatMoney(minor, d.currency);
const method = (d: OrderEmailData) => (d.fulfillment === "pickup" ? "Pickup" : "Delivery");
const itemLabel = (i: OrderEmailItem) => `${i.quantity} × ${i.name}${i.variantName ? ` (${i.variantName})` : ""}`;

function itemsText(d: OrderEmailData): string {
  const lines = d.items.map((i) => `${itemLabel(i)}  ${money(i.lineTotalMinor, d)}${i.options.length ? `\n    ${i.options.join(", ")}` : ""}`);
  if (d.deliveryFeeMinor > 0) lines.push(`Delivery  ${money(d.deliveryFeeMinor, d)}`);
  lines.push(`Total  ${money(d.totalMinor, d)}`);
  return lines.join("\n");
}

const MUTED = "color:#5b6662";
function itemsHtml(d: OrderEmailData): string {
  const row = (label: string, value: string, extra = "") =>
    `<tr><td style="padding:6px 0;font-size:14px;line-height:1.5${extra}">${label}</td><td style="padding:6px 0;font-size:14px;text-align:right;white-space:nowrap${extra}">${value}</td></tr>`;
  const items = d.items.map((i) =>
    row(`${escapeHtml(itemLabel(i))}${i.options.length ? `<br><span style="font-size:13px;${MUTED}">${escapeHtml(i.options.join(", "))}</span>` : ""}`,
      escapeHtml(money(i.lineTotalMinor, d)))).join("");
  const fee = d.deliveryFeeMinor > 0 ? row("Delivery", escapeHtml(money(d.deliveryFeeMinor, d)), `;${MUTED}`) : "";
  const total = row("<strong>Total</strong>", `<strong>${escapeHtml(money(d.totalMinor, d))}</strong>`, ";border-top:1px solid #e3e7e5");
  return `<table role="presentation" width="100%" style="border-collapse:collapse;margin:0 0 24px">${items}${fee}${total}</table>`;
}

function frame(eyebrow: string, heading: string, inner: string): string {
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f6f7f6;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#18201d">
<table role="presentation" width="100%" style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e3e7e5;border-radius:12px"><tr><td style="padding:32px">
<p style="margin:0 0 4px;font-size:13px;${MUTED}">${escapeHtml(eyebrow)}</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3">${escapeHtml(heading)}</h1>
${inner}
</td></tr></table></body></html>`;
}

const button = (href: string, label: string) =>
  `<p style="margin:0 0 24px"><a href="${escapeHtml(href)}" style="display:inline-block;background:#18201d;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">${escapeHtml(label)}</a></p>`;

/** New-order alert for the restaurant's alert addresses. No customer details. */
export function staffOrderEmail(d: OrderEmailData, orderUrl: string): EmailContent {
  const summary = `${method(d)} · ${d.branchName}`;
  return {
    subject: `New order #${d.orderNumber} · ${money(d.totalMinor, d)}`,
    text: `New order #${d.orderNumber} for ${d.brandName}\n${summary}\n\n${itemsText(d)}\n\nOpen the order: ${orderUrl}\n\nCustomer details are in the admin.`,
    html: frame(d.brandName, `New order #${d.orderNumber}`,
      `<p style="margin:0 0 16px;font-size:15px;line-height:1.6">${escapeHtml(summary)}</p>${itemsHtml(d)}${button(orderUrl, "Open the order")}
<p style="margin:0;font-size:13px;line-height:1.6;${MUTED}">Customer details are in the admin.</p>`),
  };
}

/** The customer's update for `template`, with a link to follow the order. */
export function customerOrderEmail(template: CustomerTemplate, d: OrderEmailData, trackingUrl: string): EmailContent {
  const copy = CUSTOMER_COPY[template](d);
  const showItems = template === "order_placed";
  const tail = "You're getting this email because you gave this address when you ordered.";
  return {
    subject: `${copy.subject} · ${d.brandName}`,
    text: `${copy.heading}\n\n${copy.body}\n\nOrder #${d.orderNumber} · ${method(d)} · ${d.branchName}\n${showItems ? `\n${itemsText(d)}\n` : ""}\nFollow your order: ${trackingUrl}\n\n${tail}`,
    html: frame(`${d.brandName} · Order #${d.orderNumber}`, copy.heading,
      `<p style="margin:0 0 16px;font-size:15px;line-height:1.6">${escapeHtml(copy.body)}</p>
<p style="margin:0 0 16px;font-size:14px;${MUTED}">${escapeHtml(`${method(d)} · ${d.branchName}`)}</p>${showItems ? itemsHtml(d) : ""}${button(trackingUrl, "Follow your order")}
<p style="margin:0;font-size:13px;line-height:1.6;${MUTED}">${tail}</p>`),
  };
}

/** `a•••@gmail.com`: enough for staff to recognise an address, not to read it out. */
export function maskEmail(email: string): string {
  const [user = "", domain = ""] = email.split("@");
  return `${user.slice(0, 1)}•••@${domain}`.slice(0, 80);
}

/** Wait before retry number `attempt` (1-based): 30s, 2m, 10m, 30m, 2h, ±20%. */
export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  const steps = [30, 120, 600, 1800, 7200];
  const base = steps[Math.min(Math.max(attempt, 1), steps.length) - 1]! * 1000;
  return Math.round(base * (0.8 + 0.4 * random()));
}

/** Tries before an event is given up and shown to the restaurant. */
export const MAX_ATTEMPTS = 6;

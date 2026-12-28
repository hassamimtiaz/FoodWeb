"use server";

import { headers } from "next/headers";
import {
  QuoteChangedError, getOrderByTracking, getQuote, isAppError, placeOrder, resolveSite,
  type OrderingState, type Quote, type TrackedOrder,
} from "@repo/core";
import { pools } from "@/lib/server/db";
import { sendNotificationsSoon } from "@/lib/server/outbox";
import { allow } from "@/lib/server/rate-limit";

// Public storefront actions (no sign-in). The business always comes from the request's own
// Host header, checked against the registry; nothing the browser sends picks it. Next.js
// checks the Origin of every server action. No redirect() here (ADR-018).

type Fields = Readonly<Record<string, string>>;
export type QuoteResult = { quote?: Quote; ordering?: OrderingState; error?: string; fields?: Fields };
export type PlaceResult = {
  placed?: { orderNumber: number; trackingToken: string };
  error?: string;
  code?: string;
  fields?: Fields;
  /** When prices changed: the new quote to show before the customer confirms again. */
  quote?: Quote;
};
export type TrackedOrderView = Omit<TrackedOrder, "placedAt" | "timeline"> & { placedAt: string; timeline: { status: TrackedOrder["status"]; at: string }[] };
export type TrackResult = { order?: TrackedOrderView; error?: string };

const UNAVAILABLE = "This restaurant isn't taking orders online right now.";
const BUSY = "Too many tries. Wait a minute and try again.";

async function request() {
  const h = await headers();
  const site = await resolveSite(pools().platform, h.get("host"));
  // On Vercel the first forwarded address is the visitor's; locally there's none.
  const visitor = (h.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || "local";
  return { site, visitor };
}

const failure = (e: unknown) => {
  if (isAppError(e)) return { error: e.message, code: e.code, fields: e.fields };
  throw e;
};

export async function quoteAction(cart: unknown): Promise<QuoteResult> {
  const { site, visitor } = await request();
  if (!site || site.status !== "active") return { error: UNAVAILABLE };
  if (!allow(`quote:${site.tenantId}:${visitor}`, 120)) return { error: BUSY };
  try {
    return await getQuote(pools().router, site, cart);
  } catch (e) {
    const { error, fields } = failure(e);
    return { error, fields };
  }
}

export async function placeOrderAction(input: unknown): Promise<PlaceResult> {
  const { site, visitor } = await request();
  if (!site) return { error: UNAVAILABLE };
  if (!allow(`order:${site.tenantId}:${visitor}`, 10)) return { error: BUSY, code: "RATE_LIMITED" };
  try {
    const placed = await placeOrder(pools().router, site, input);
    // The staff alert and the customer's confirmation go out after this response.
    sendNotificationsSoon(site.tenantId);
    return { placed: { orderNumber: placed.orderNumber, trackingToken: placed.trackingToken } };
  } catch (e) {
    if (e instanceof QuoteChangedError) return { error: e.message, code: e.code, quote: e.quote };
    return failure(e);
  }
}

export async function trackOrderAction(token: unknown): Promise<TrackResult> {
  const { site, visitor } = await request();
  if (!site || site.status === "onboarding") return { error: "Order not found. Check the link you were given." };
  if (!allow(`track:${site.tenantId}:${visitor}`, 60)) return { error: BUSY };
  try {
    const o = await getOrderByTracking(pools().router, site, token);
    return { order: { ...o, placedAt: o.placedAt.toISOString(), timeline: o.timeline.map((t) => ({ status: t.status, at: t.at.toISOString() })) } };
  } catch (e) {
    return { error: failure(e).error };
  }
}

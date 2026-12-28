"use server";

import { changeOrderStatus, isAppError, recordCashPayment, recordCashRefund, requireTenantAccess, type TenantContext } from "@repo/core";
import { pools } from "@/lib/server/db";
import { sendNotificationsSoon } from "@/lib/server/outbox";
import { getPrincipal } from "@/lib/server/session";

// No redirect() here (ADR-018). The core services check the person's branch, each step's
// permission and the version the screen last saw; nothing here grants access.

export type StatusResult = { ok?: true; error?: string; code?: string; fields?: Readonly<Record<string, string>> };

async function asMember(tenantId: string, work: (ctx: TenantContext) => Promise<unknown>): Promise<StatusResult> {
  const principal = await getPrincipal();
  if (!principal) return { error: "Your session ended. Sign in again.", code: "UNAUTHENTICATED" };
  try {
    const ctx = await requireTenantAccess(pools().platform, principal, String(tenantId));
    await work(ctx);
    // Each change writes an outbox event; the customer's email goes out after this response.
    sendNotificationsSoon(ctx.tenantId);
    return { ok: true };
  } catch (e) {
    if (isAppError(e)) return { error: e.message, code: e.code, fields: e.fields };
    throw e;
  }
}

const text = (value: unknown) => (typeof value === "string" ? value.slice(0, 600) : undefined);
const flag = (value: unknown) => (typeof value === "boolean" ? value : undefined);

export type StatusOptions = { reason?: string; cashReceived?: boolean; cashReturned?: boolean };

export async function changeStatusAction(
  tenantId: string, orderId: string, to: string, expectedVersion: number, options: StatusOptions = {},
): Promise<StatusResult> {
  return asMember(tenantId, (ctx) => changeOrderStatus(pools().router, ctx, {
    orderId: String(orderId),
    to: String(to),
    expectedVersion: Number(expectedVersion),
    reason: text(options?.reason),
    cashReceived: flag(options?.cashReceived),
    cashReturned: flag(options?.cashReturned),
  }));
}

export async function recordCashAction(tenantId: string, orderId: string): Promise<StatusResult> {
  return asMember(tenantId, (ctx) => recordCashPayment(pools().router, ctx, String(orderId)));
}

export async function recordRefundAction(tenantId: string, orderId: string, reason: string): Promise<StatusResult> {
  return asMember(tenantId, (ctx) => recordCashRefund(pools().router, ctx, String(orderId), text(reason)));
}

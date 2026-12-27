"use server";

import {
  changeTenantStatus, createBusiness, createOwnerInvite, isAppError, retryProvisioning, revokeInvite,
  type StatusAction, type TenantStatus,
} from "@repo/core";
import { inviteDeps, onboardingDeps, pools } from "@/lib/server/db";
import { getPrincipal } from "@/lib/server/session";

// No redirect() here (ADR-018): actions return where to go and the client navigates.
// Platform-owner access is enforced by the core services, which every action calls.

export type NewBusinessState = {
  error?: string;
  fields?: Readonly<Record<string, string>>;
  values?: Record<string, string>;
  redirectTo?: string;
};

const FIELDS = ["name", "slug", "ownerEmail", "currency", "timezone"] as const;

export async function createBusinessAction(_prev: NewBusinessState, form: FormData): Promise<NewBusinessState> {
  const values = Object.fromEntries(FIELDS.map((f) => [f, String(form.get(f) ?? "").slice(0, 200)]));
  const principal = await getPrincipal();
  if (!principal) return { error: "Your session ended. Sign in again.", values, redirectTo: "/login?next=%2Ftenants%2Fnew" };

  try {
    const result = await createBusiness(
      onboardingDeps(),
      principal,
      { name: values.name!, slug: values.slug!, ownerEmail: values.ownerEmail!, currency: values.currency as "PKR", timezone: values.timezone! },
      String(form.get("idempotencyKey") ?? ""),
    );
    // Invite the owner once setup is done (spec 16.2 step 7). A replayed request doesn't invite
    // again. If this fails, the detail page shows it and offers to send a new invite.
    if (result.state === "succeeded" && !result.replayed) {
      await createOwnerInvite(inviteDeps(), principal, result.tenantId, values.ownerEmail!)
        .catch((e) => console.error("Owner invite failed:", isAppError(e) ? e.message : e));
    }
    // Succeeded or failed, the detail page shows the setup steps (and Retry on failure).
    return { redirectTo: `/tenants/${result.tenantId}` };
  } catch (e) {
    if (isAppError(e) && e.code !== "NOT_FOUND") return { error: e.message, fields: e.fields, values };
    throw e;
  }
}

export async function retryProvisioningAction(jobId: string): Promise<{ error?: string }> {
  const principal = await getPrincipal();
  if (!principal) return { error: "Your session ended. Sign in again." };
  try {
    await retryProvisioning(onboardingDeps(), principal, jobId);
    return {};
  } catch (e) {
    if (isAppError(e)) return { error: e.message };
    throw e;
  }
}

export type InviteState = {
  error?: string;
  fields?: Readonly<Record<string, string>>;
  email?: string;
  /** The new link, shown once to copy. */
  sent?: { link: string; email: string; emailed: boolean; reason?: string };
};

/** Sends a new owner invite (revoking any open one) and returns its link once. */
export async function sendOwnerInviteAction(tenantId: string, _prev: InviteState, form: FormData): Promise<InviteState> {
  const email = String(form.get("email") ?? "").slice(0, 320);
  const principal = await getPrincipal();
  if (!principal) return { error: "Your session ended. Sign in again.", email };
  try {
    const invite = await createOwnerInvite(inviteDeps(), principal, tenantId, email);
    return {
      email: invite.email,
      sent: {
        link: invite.link, email: invite.email, emailed: invite.delivery.sent,
        reason: invite.delivery.sent ? undefined : invite.delivery.reason,
      },
    };
  } catch (e) {
    if (isAppError(e)) return { error: e.message, fields: e.fields, email };
    throw e;
  }
}

export async function revokeOwnerInviteAction(invitationId: string): Promise<{ error?: string }> {
  const principal = await getPrincipal();
  if (!principal) return { error: "Your session ended. Sign in again." };
  try {
    await revokeInvite(pools().platform, principal, invitationId);
    return {};
  } catch (e) {
    if (isAppError(e)) return { error: e.message };
    throw e;
  }
}

export type StatusChangeState = {
  error?: string;
  fields?: Readonly<Record<string, string>>;
  values?: { reason: string; confirmSlug: string };
  done?: boolean;
};

const ACTIONS: readonly StatusAction[] = ["suspend", "resume", "archive"];

/** Suspend, resume or archive a business; core checks the transition, reason and confirmation. */
export async function changeStatusAction(
  tenantId: string,
  action: StatusAction,
  expectedStatus: TenantStatus,
  _prev: StatusChangeState,
  form: FormData,
): Promise<StatusChangeState> {
  const values = {
    reason: String(form.get("reason") ?? "").slice(0, 600),
    confirmSlug: String(form.get("confirmSlug") ?? "").slice(0, 100),
  };
  if (!ACTIONS.includes(action)) return { error: "Unknown action.", values };
  const principal = await getPrincipal();
  if (!principal) return { error: "Your session ended. Sign in again.", values };
  try {
    await changeTenantStatus(pools().platform, principal, tenantId, action, { expectedStatus, ...values });
    return { done: true };
  } catch (e) {
    if (isAppError(e)) return { error: e.message, fields: e.fields, values };
    throw e;
  }
}

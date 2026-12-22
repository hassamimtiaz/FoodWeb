"use server";

import { createBusiness, isAppError, retryProvisioning } from "@repo/core";
import { onboardingDeps } from "@/lib/server/db";
import { createDevOwner, devInstantOwnerEnabled } from "@/lib/server/dev-owner";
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
    // LOCAL ONLY: give the owner a login now instead of an invitation. If this fails, the
    // detail page offers it again; the business itself is already created.
    if (devInstantOwnerEnabled() && result.state === "succeeded") {
      await createDevOwner(principal, result.tenantId).catch((e) => console.error("Dev owner login failed:", e));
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

/** LOCAL ONLY (DEV_INSTANT_OWNER): give the pending owner a login with the dev password. */
export async function createDevOwnerAction(tenantId: string): Promise<{ error?: string }> {
  const principal = await getPrincipal();
  if (!principal) return { error: "Your session ended. Sign in again." };
  if (!devInstantOwnerEnabled()) return { error: "This is only available in local development." };
  try {
    await createDevOwner(principal, tenantId);
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Couldn't create the owner login." };
  }
}

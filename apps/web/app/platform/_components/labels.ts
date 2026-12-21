import type { TenantStatus } from "@repo/core";
import type { Tone } from "@/components/ui";

// Every lifecycle state (spec 8.2), as the platform console shows it.
const TENANT_STATUS: Record<TenantStatus, { label: string; tone: Tone }> = {
  approved: { label: "Approved", tone: "neutral" },
  provisioning: { label: "Provisioning", tone: "accent" },
  provisioning_failed: { label: "Setup failed", tone: "danger" },
  onboarding: { label: "Setting up", tone: "warning" },
  active: { label: "Active", tone: "success" },
  suspended: { label: "Suspended", tone: "danger" },
  migrating: { label: "Migrating", tone: "warning" },
  archived: { label: "Archived", tone: "neutral" },
};

export const tenantStatus = (status: TenantStatus) => TENANT_STATUS[status];

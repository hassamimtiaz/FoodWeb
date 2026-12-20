import type { TenantRole, TenantStatus } from "@repo/core";
import type { Tone } from "@/components/ui";

const ROLE_LABELS: Record<TenantRole, string> = {
  owner: "Owner",
  admin: "Admin",
  branch_manager: "Branch manager",
  cashier: "Cashier",
  kitchen: "Kitchen",
  inventory_manager: "Inventory manager",
};

export const roleLabel = (role: TenantRole) => ROLE_LABELS[role];

/** Badge for a business that isn't simply open; null when it is active. */
export function tenantStatusBadge(status: TenantStatus): { label: string; tone: Tone } | null {
  if (status === "onboarding") return { label: "Setting up", tone: "warning" };
  if (status === "suspended") return { label: "Suspended", tone: "danger" };
  return null;
}

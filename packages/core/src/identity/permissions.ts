/** Fixed MVP roles and their permissions (spec 6.2). Checked on the server only. */
export const TENANT_ROLES = ["owner", "admin", "branch_manager", "cashier", "kitchen", "inventory_manager"] as const;
export type TenantRole = (typeof TENANT_ROLES)[number];

export type Permission =
  | "business.manage"
  | "staff.manage"
  | "domain.manage"
  | "branding.manage"
  | "branch.manage"
  | "menu.read"
  | "menu.manage"
  | "order.create"
  | "order.read"
  | "order.manage"
  | "order.accept"
  | "order.prepare"
  | "order.ready"
  | "cash.record"
  | "report.view";

const ORDER_HANDLING: Permission[] = ["order.read", "order.manage", "order.accept", "order.prepare", "order.ready", "cash.record"];

const ROLE_PERMISSIONS: Record<TenantRole, readonly Permission[]> = {
  owner: [
    "business.manage", "staff.manage", "domain.manage", "branding.manage", "branch.manage",
    "menu.read", "menu.manage", "order.create", ...ORDER_HANDLING, "report.view",
  ],
  admin: ["branding.manage", "menu.read", "menu.manage", ...ORDER_HANDLING, "report.view"],
  branch_manager: ["branch.manage", "menu.read", ...ORDER_HANDLING, "report.view"],
  cashier: ["menu.read", "order.create", "order.read", "order.accept", "cash.record"],
  kitchen: ["menu.read", "order.read", "order.prepare", "order.ready"],
  inventory_manager: ["menu.read"],
};

export function permissionsFor(role: TenantRole): ReadonlySet<Permission> {
  return new Set(ROLE_PERMISSIONS[role]);
}

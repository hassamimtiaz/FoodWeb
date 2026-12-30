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
  | "report.view"
  // Inventory (ADR-023): see stock, manage ingredients and stock entries, record waste.
  | "inventory.read"
  | "inventory.manage"
  | "inventory.waste";

const ORDER_HANDLING: Permission[] = ["order.read", "order.manage", "order.accept", "order.prepare", "order.ready", "cash.record"];
const INVENTORY: Permission[] = ["inventory.read", "inventory.manage", "inventory.waste"];

const ROLE_PERMISSIONS: Record<TenantRole, readonly Permission[]> = {
  owner: [
    "business.manage", "staff.manage", "domain.manage", "branding.manage", "branch.manage",
    "menu.read", "menu.manage", "order.create", ...ORDER_HANDLING, "report.view", ...INVENTORY,
  ],
  admin: ["branding.manage", "menu.read", "menu.manage", ...ORDER_HANDLING, "report.view", ...INVENTORY],
  branch_manager: ["branch.manage", "menu.read", ...ORDER_HANDLING, "report.view", ...INVENTORY],
  cashier: ["menu.read", "order.create", "order.read", "order.accept", "cash.record"],
  // The kitchen sees stock and records what it throws away, nothing more.
  kitchen: ["menu.read", "order.read", "order.prepare", "order.ready", "inventory.read", "inventory.waste"],
  inventory_manager: ["menu.read", ...INVENTORY],
};

export function permissionsFor(role: TenantRole): ReadonlySet<Permission> {
  return new Set(ROLE_PERMISSIONS[role]);
}

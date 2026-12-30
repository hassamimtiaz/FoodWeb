import { describe, expect, it } from "vitest";
import { TENANT_ROLES, permissionsFor } from "./permissions";

describe("permissionsFor", () => {
  it("only owners manage staff, the business and domains", () => {
    for (const role of TENANT_ROLES) {
      const p = permissionsFor(role);
      for (const perm of ["staff.manage", "business.manage", "domain.manage"] as const) {
        expect(p.has(perm), `${role} ${perm}`).toBe(role === "owner");
      }
    }
  });
  it("every role can read the menu", () => {
    for (const role of TENANT_ROLES) expect(permissionsFor(role).has("menu.read")).toBe(true);
  });
  it("inventory: cashiers see none of it, the kitchen only records waste", () => {
    expect([...permissionsFor("cashier")].filter((p) => p.startsWith("inventory."))).toEqual([]);
    const kitchen = permissionsFor("kitchen");
    expect([kitchen.has("inventory.read"), kitchen.has("inventory.waste"), kitchen.has("inventory.manage")]).toEqual([true, true, false]);
    for (const role of ["owner", "admin", "branch_manager", "inventory_manager"] as const) {
      expect(permissionsFor(role).has("inventory.manage"), role).toBe(true);
    }
  });
  it("kitchen staff can't take payments or edit the menu", () => {
    const p = permissionsFor("kitchen");
    expect(p.has("cash.record")).toBe(false);
    expect(p.has("menu.manage")).toBe(false);
  });
});

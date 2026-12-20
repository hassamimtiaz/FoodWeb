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
  it("kitchen staff can't take payments or edit the menu", () => {
    const p = permissionsFor("kitchen");
    expect(p.has("cash.record")).toBe(false);
    expect(p.has("menu.manage")).toBe(false);
  });
});

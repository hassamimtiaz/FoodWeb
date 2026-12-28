import { describe, expect, it } from "vitest";
import { permissionsFor } from "../identity/permissions";
import {
  allowedSteps, canRecordCash, canRecordRefund, FINISHED, ORDER_STATUSES, QUEUE_TABS, refundOwed, seesCustomerDetails, stepsFrom,
} from "./status";

const to = (steps: { to: string }[]) => steps.map((s) => s.to);

describe("order status rules (spec 11.3)", () => {
  it("follows the spec's state machine for pickup and delivery", () => {
    expect(to(stepsFrom("placed", "pickup"))).toEqual(["accepted", "rejected", "cancelled"]);
    expect(to(stepsFrom("accepted", "pickup"))).toEqual(["preparing", "cancelled"]);
    expect(to(stepsFrom("preparing", "delivery"))).toEqual(["ready", "cancelled"]);
    expect(to(stepsFrom("ready", "pickup"))).toEqual(["completed", "cancelled"]);
    expect(to(stepsFrom("ready", "delivery"))).toEqual(["out_for_delivery", "cancelled"]);
    expect(to(stepsFrom("out_for_delivery", "delivery"))).toEqual(["completed"]);
  });

  it("allows nothing after an order is finished", () => {
    for (const status of FINISHED) {
      expect(stepsFrom(status, "pickup")).toEqual([]);
      expect(stepsFrom(status, "delivery")).toEqual([]);
    }
  });

  it("never skips a step", () => {
    expect(to(stepsFrom("placed", "pickup"))).not.toContain("ready");
    expect(to(stepsFrom("accepted", "delivery"))).not.toContain("completed");
  });

  it("asks for a reason only to reject or cancel", () => {
    for (const status of ORDER_STATUSES) {
      for (const step of [...stepsFrom(status, "pickup"), ...stepsFrom(status, "delivery")]) {
        expect(Boolean(step.needsReason)).toBe(step.to === "rejected" || step.to === "cancelled");
      }
    }
  });

  it("gives each role its own steps", () => {
    const cashier = permissionsFor("cashier");
    const kitchen = permissionsFor("kitchen");
    const manager = permissionsFor("branch_manager");
    expect(to(allowedSteps("placed", "pickup", cashier))).toEqual(["accepted", "rejected"]);
    expect(to(allowedSteps("placed", "pickup", kitchen))).toEqual([]);
    expect(to(allowedSteps("accepted", "pickup", cashier))).toEqual([]);
    expect(to(allowedSteps("accepted", "pickup", kitchen))).toEqual(["preparing"]);
    expect(to(allowedSteps("preparing", "pickup", kitchen))).toEqual(["ready"]);
    expect(to(allowedSteps("ready", "pickup", kitchen))).toEqual([]);
    expect(to(allowedSteps("ready", "pickup", cashier))).toEqual(["completed"]);
    expect(to(allowedSteps("placed", "delivery", manager))).toEqual(["accepted", "rejected", "cancelled"]);
    expect(allowedSteps("placed", "pickup", permissionsFor("inventory_manager"))).toEqual([]);
  });

  it("shows customer details to front-of-house roles only", () => {
    expect(seesCustomerDetails(permissionsFor("cashier"))).toBe(true);
    expect(seesCustomerDetails(permissionsFor("owner"))).toBe(true);
    expect(seesCustomerDetails(permissionsFor("kitchen"))).toBe(false);
  });

  it("puts every status in exactly one queue tab", () => {
    for (const status of ORDER_STATUSES) {
      expect(QUEUE_TABS.filter((t) => t.statuses.includes(status))).toHaveLength(1);
    }
  });

  it("records cash only once the order is taken, and only once", () => {
    const cashier = permissionsFor("cashier");
    expect(canRecordCash("placed", "unpaid", cashier)).toBe(false);
    for (const status of ["accepted", "preparing", "ready", "out_for_delivery", "completed"] as const) {
      expect(canRecordCash(status, "unpaid", cashier)).toBe(true);
    }
    expect(canRecordCash("rejected", "unpaid", cashier)).toBe(false);
    expect(canRecordCash("cancelled", "unpaid", cashier)).toBe(false);
    expect(canRecordCash("completed", "paid", cashier)).toBe(false);
    expect(canRecordCash("completed", "unpaid", permissionsFor("kitchen"))).toBe(false);
  });

  it("owes a refund only for a cancelled order whose cash was kept, and lets managers record it", () => {
    expect(refundOwed("cancelled", "paid")).toBe(true);
    expect(refundOwed("cancelled", "unpaid")).toBe(false);
    expect(refundOwed("completed", "paid")).toBe(false);
    expect(refundOwed("cancelled", "refunded")).toBe(false);
    expect(canRecordRefund("cancelled", "paid", permissionsFor("branch_manager"))).toBe(true);
    expect(canRecordRefund("cancelled", "paid", permissionsFor("cashier"))).toBe(false);
  });
});

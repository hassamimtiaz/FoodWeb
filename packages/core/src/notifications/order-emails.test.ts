import { describe, expect, it } from "vitest";
import { CUSTOMER_TEMPLATES, MAX_ATTEMPTS, customerOrderEmail, maskEmail, retryDelayMs, staffOrderEmail, type OrderEmailData } from "./order-emails";

const order: OrderEmailData = {
  brandName: "Test <Diner>",
  orderNumber: 42,
  fulfillment: "delivery",
  branchName: "Main",
  items: [
    { name: "Burger", variantName: "Large", quantity: 2, lineTotalMinor: 100000, options: ["Garlic dip", "Cheese"] },
    { name: "Cola", variantName: null, quantity: 1, lineTotalMinor: 15000, options: [] },
  ],
  subtotalMinor: 115000,
  deliveryFeeMinor: 15000,
  totalMinor: 130000,
  currency: "PKR",
};

describe("staffOrderEmail", () => {
  it("lists the order without customer details and links to the admin", () => {
    const e = staffOrderEmail(order, "https://admin.example.com/t/1/orders/2");
    expect(e.subject).toMatch(/^New order #42 · Rs\s?1,300/);
    expect(e.text).toContain("2 × Burger (Large)");
    expect(e.text).toContain("Garlic dip, Cheese");
    expect(e.text).toContain("Delivery · Main");
    expect(e.text).toContain("https://admin.example.com/t/1/orders/2");
    expect(e.html).toContain('href="https://admin.example.com/t/1/orders/2"');
    // Brand names are escaped in HTML.
    expect(e.html).toContain("Test &lt;Diner&gt;");
    expect(e.html).not.toContain("<Diner>");
  });
});

describe("customerOrderEmail", () => {
  it("has a subject, a tracking link and no staff reason for every update", () => {
    for (const t of CUSTOMER_TEMPLATES) {
      const e = customerOrderEmail(t, order, "https://diner.example.com/order#code");
      expect(e.subject).toContain("#42");
      expect(e.subject).toContain("Test <Diner>");
      expect(e.text).toContain("https://diner.example.com/order#code");
      expect(e.html).toContain('href="https://diner.example.com/order#code"');
      expect(e.text.toLowerCase()).not.toContain("reason");
    }
  });

  it("shows the items only in the confirmation", () => {
    expect(customerOrderEmail("order_placed", order, "u").text).toContain("2 × Burger (Large)");
    expect(customerOrderEmail("order_placed", order, "u").text).toContain("cash on delivery");
    expect(customerOrderEmail("order_accepted", order, "u").text).not.toContain("Burger");
    expect(customerOrderEmail("order_ready", { ...order, fulfillment: "pickup" }, "u").text).toContain("Collect it from Main");
  });
});

describe("helpers", () => {
  it("hides most of an address", () => {
    expect(maskEmail("ahmed@gmail.com")).toBe("a•••@gmail.com");
    expect(maskEmail("x@y.co")).toBe("x•••@y.co");
  });

  it("waits longer after each failed try, with a little randomness", () => {
    expect(retryDelayMs(1, () => 0.5)).toBe(30_000);
    expect(retryDelayMs(2, () => 0.5)).toBe(120_000);
    expect(retryDelayMs(5, () => 0.5)).toBe(7_200_000);
    expect(retryDelayMs(9, () => 0.5)).toBe(7_200_000);
    expect(retryDelayMs(1, () => 0)).toBe(24_000);
    expect(retryDelayMs(1, () => 1)).toBe(36_000);
    expect(MAX_ATTEMPTS).toBe(6);
  });
});

import { describe, expect, it } from "vitest";
import { normalizeDomainInput, resolveAddress } from "./domains";

const deps = { baseDomain: "foodweb.store", staffHosts: ["admin.foodweb.store", "platform.foodweb.store"] };
const fieldsOf = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as { fields?: Record<string, string> }).fields; }
  throw new Error("expected a refusal");
};

describe("normalizeDomainInput", () => {
  it("tidies what people paste", () => {
    expect(normalizeDomainInput("foodweb.store")).toBe("foodweb.store");
    expect(normalizeDomainInput("  https://FoodWeb.Store/  ")).toBe("foodweb.store");
    expect(normalizeDomainInput("http://order.restaurant.co.uk")).toBe("order.restaurant.co.uk");
    expect(normalizeDomainInput("restaurant.com.")).toBe("restaurant.com");
    expect(normalizeDomainInput("xn--caf-dma.com")).toBe("xn--caf-dma.com");
  });

  it("refuses anything that isn't a plain domain", () => {
    for (const bad of ["", "localhost", "foodweb", "foodweb.store/menu", "foodweb.store:443", "1.2.3.4",
      "user@foodweb.store", "food web.store", "-food.store", "foodweb.s", "foodweb.123"]) {
      expect(normalizeDomainInput(bad), bad).toBeNull();
    }
  });
});

describe("resolveAddress", () => {
  it("builds a subdomain of the platform's domain", () => {
    expect(resolveAddress({ kind: "subdomain", subdomain: "Burger-Hub" }, deps))
      .toEqual({ hostname: "burger-hub.foodweb.store", type: "platform_subdomain" });
  });

  it("takes a whole domain, including the platform's own apex for the pilot", () => {
    expect(resolveAddress({ kind: "custom", domain: "https://foodweb.store/" }, deps))
      .toEqual({ hostname: "foodweb.store", type: "custom" });
    expect(resolveAddress({ kind: "custom", domain: "order.restaurant.com" }, deps))
      .toEqual({ hostname: "order.restaurant.com", type: "custom" });
  });

  it("refuses staff hosts, other platform subdomains and bad names, on the right field", () => {
    expect(fieldsOf(() => resolveAddress({ kind: "custom", domain: "admin.foodweb.store" }, deps)))
      .toEqual({ domain: "That address is used by the platform itself." });
    expect(fieldsOf(() => resolveAddress({ kind: "custom", domain: "https://www.foodweb.store/" }, deps)))
      .toEqual({ domain: "Enter it without www, like foodweb.store. The www address sends visitors there." });
    expect(fieldsOf(() => resolveAddress({ kind: "custom", domain: "www.restaurant.com" }, deps)))
      .toEqual({ domain: "Enter it without www, like restaurant.com. The www address sends visitors there." });
    expect(fieldsOf(() => resolveAddress({ kind: "custom", domain: "burgers.foodweb.store" }, deps)))
      .toEqual({ domain: 'For an address ending in .foodweb.store, choose "Subdomain" instead.' });
    expect(fieldsOf(() => resolveAddress({ kind: "custom", domain: "" }, deps)))
      .toEqual({ domain: "Enter the domain, like restaurant.com." });
    expect(fieldsOf(() => resolveAddress({ kind: "custom", domain: "foodweb.store/menu" }, deps)))
      .toEqual({ domain: "Enter a domain like restaurant.com, without https:// or a path." });
    expect(fieldsOf(() => resolveAddress({ kind: "subdomain", subdomain: "admin" }, deps, "slug")))
      .toEqual({ slug: "That address is reserved. Choose another." });
    expect(fieldsOf(() => resolveAddress({ kind: "subdomain", subdomain: "a.b" }, deps)))
      .toEqual({ subdomain: "Use lowercase letters, numbers and single hyphens, starting and ending with a letter or number." });
  });
});

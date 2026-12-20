import { describe, expect, it } from "vitest";
import { normalizeHost, subdomainSlug } from "./host";

describe("normalizeHost", () => {
  it.each([
    ["FoodWeb.Example.com", "foodweb.example.com"],
    ["foodweb.example.com.", "foodweb.example.com"],
    ["foodweb.localhost:3000", "foodweb.localhost"],
    ["order.foodweb.pk", "order.foodweb.pk"],
  ])("accepts %s", (input, expected) => expect(normalizeHost(input)).toBe(expected));

  it.each([
    "", "user:pass@example.com", "example.com/path", "example.com?x=1", "127.0.0.1", "[::1]",
    "exa_mple.com", "-bad.example.com", "example.com:99999", "a..b.com",
  ])("rejects %j", (input) => expect(normalizeHost(input)).toBeNull());
});

describe("subdomainSlug", () => {
  it("reads the slug of a direct subdomain", () => {
    expect(subdomainSlug("foodweb.example.com", "example.com")).toBe("foodweb");
  });
  it.each([
    ["example.com", "the base domain itself"],
    ["a.b.example.com", "nested subdomains"],
    ["admin.example.com", "reserved names"],
    ["foodweb.example.com.evil.com", "lookalike hosts"],
    ["foo--bar.example.com", "double hyphens"],
  ])("rejects %s (%s)", (host) => expect(subdomainSlug(host, "example.com")).toBeNull());
});

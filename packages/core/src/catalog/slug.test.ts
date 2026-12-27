import { describe, expect, it } from "vitest";
import { nextFreeSlug, slugify } from "./slug";

const SLUG = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/; // the database's check

describe("slugify", () => {
  it.each([
    ["Chicken Strips (5 pc)", "chicken-strips-5-pc"],
    ["  Fries  ", "fries"],
    ["Mac & Cheese", "mac-and-cheese"],
    ["Crème brûlée", "creme-brulee"],
    ["--Wrap--", "wrap"],
  ])("%j -> %s", (name, expected) => expect(slugify(name, "item")).toBe(expected));

  it("falls back when nothing usable is left", () => expect(slugify("شوارما", "item")).toBe("item"));

  it("stays within the database rule, even for long names", () => {
    const slug = slugify(`${"a".repeat(49)} ${"b".repeat(60)}`, "item");
    expect(slug.length).toBeLessThanOrEqual(50);
    expect(slug).toMatch(SLUG);
    expect(`${slug}-999`).toMatch(SLUG);
  });
});

describe("nextFreeSlug", () => {
  it("keeps the base when it's free", () => expect(nextFreeSlug("fries", ["wings"])).toBe("fries"));
  it("adds the first free number", () => expect(nextFreeSlug("fries", ["fries", "fries-2"])).toBe("fries-3"));
});

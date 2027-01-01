import { describe, expect, it } from "vitest";
import { cleanBadges, describeSelectionRule, quickAddable } from "./rules";

describe("describeSelectionRule", () => {
  it.each([
    [0, 1, "Optional, pick one"],
    [0, 3, "Optional, up to 3"],
    [1, 1, "Required, pick one"],
    [2, 2, "Required, pick 2"],
    [1, 3, "Required, pick 1 to 3"],
  ])("min %i, max %i -> %s", (min, max, text) => expect(describeSelectionRule(min, max)).toBe(text));
});

describe("badges and quick add", () => {
  it("keeps known badges in the fixed order without repeats", () => {
    expect(cleanBadges(["spicy", "new", "spicy", "fake"])).toEqual(["new", "spicy"]);
    expect(cleanBadges([])).toEqual([]);
  });
  it("quick-adds only items with nothing to choose", () => {
    expect(quickAddable({ sizes: [], optionGroups: [] })).toBe(true);
    expect(quickAddable({ sizes: [], optionGroups: [{ minSelections: 0 }] })).toBe(false);
    expect(quickAddable({ sizes: [], optionGroups: [{ minSelections: 1 }] })).toBe(false);
    expect(quickAddable({ sizes: [{}], optionGroups: [] })).toBe(false);
  });
});

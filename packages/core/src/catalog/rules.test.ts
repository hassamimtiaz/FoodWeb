import { describe, expect, it } from "vitest";
import { describeSelectionRule } from "./rules";

describe("describeSelectionRule", () => {
  it.each([
    [0, 1, "Optional, pick one"],
    [0, 3, "Optional, up to 3"],
    [1, 1, "Required, pick one"],
    [2, 2, "Required, pick 2"],
    [1, 3, "Required, pick 1 to 3"],
  ])("min %i, max %i -> %s", (min, max, text) => expect(describeSelectionRule(min, max)).toBe(text));
});

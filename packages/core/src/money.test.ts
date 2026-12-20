import { describe, expect, it } from "vitest";
import { assertMinor, parseMoney } from "./money";

describe("parseMoney", () => {
  it.each([
    ["350", 35000],
    ["349.5", 34950],
    ["0.10", 10],
    ["1,250", 125000],
    ["0", 0],
  ])("%s -> %i", (input, expected) => expect(parseMoney(input)).toBe(expected));

  it.each(["", "-1", "1.234", "abc", "1e3", "12345678901"])("rejects %j", (input) =>
    expect(parseMoney(input)).toBeNull(),
  );

  it("avoids floating point errors", () => expect(parseMoney("1.15")).toBe(115));
});

describe("assertMinor", () => {
  it.each([-1, 1.5, Number.MAX_SAFE_INTEGER])("rejects %d", (v) => expect(() => assertMinor(v)).toThrow());
});

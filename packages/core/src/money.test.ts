import { describe, expect, it } from "vitest";
import { assertMinor, minorToInput, parseMoney, parseMoneyDelta } from "./money";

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

describe("parseMoneyDelta", () => {
  it.each([
    ["50", 5000],
    ["+50", 5000],
    ["-50", -5000],
    ["-0.5", -50],
    ["0", 0],
  ])("%s -> %i", (input, expected) => expect(parseMoneyDelta(input)).toBe(expected));

  it.each(["", "-", "--5", "+-5", "5-", "abc", "-1.234"])("rejects %j", (input) =>
    expect(parseMoneyDelta(input)).toBeNull(),
  );
});

describe("minorToInput", () => {
  it.each([
    [35000, "350"],
    [34950, "349.50"],
    [5, "0.05"],
    [0, "0"],
    [-5000, "-50"],
  ])("%i -> %s", (minor, expected) => expect(minorToInput(minor)).toBe(expected));

  it("round-trips with the parsers", () => {
    for (const m of [0, 1, 99, 100, 123456, -250]) expect(parseMoneyDelta(minorToInput(m))).toBe(m);
  });
});

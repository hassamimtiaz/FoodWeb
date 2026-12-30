import { describe, expect, it } from "vitest";
import { fitsUnit, formatQuantity, parseQuantity, toBase } from "./units";

describe("inventory units", () => {
  it("reads typed quantities", () => {
    expect(parseQuantity("100")).toBe(100);
    expect(parseQuantity(" 2.5 ")).toBe(2.5);
    expect(parseQuantity("1,000")).toBe(1000);
    expect(parseQuantity("0.125")).toBe(0.125);
    for (const bad of ["", "-1", "1.2345", "abc", "1e3"]) expect(parseQuantity(bad), bad).toBeNull();
  });

  it("converts kilograms and litres to base units", () => {
    expect(toBase(2.5, "kg")).toBe(2500);
    expect(toBase(1.2, "l")).toBe(1200);
    expect(toBase(0.001, "kg")).toBe(1);
    expect(toBase(12, "piece")).toBe(12);
    expect(toBase(0.1 + 0.2, "g")).toBe(0.3);
  });

  it("only allows units that match the ingredient", () => {
    expect(fitsUnit("kg", "g")).toBe(true);
    expect(fitsUnit("l", "g")).toBe(false);
    expect(fitsUnit("piece", "ml")).toBe(false);
  });

  it("shows quantities in the easiest unit", () => {
    expect(formatQuantity(12, "piece")).toBe("12 pcs");
    expect(formatQuantity(750, "g")).toBe("750 g");
    expect(formatQuantity(2500, "g")).toBe("2.5 kg");
    expect(formatQuantity(1200, "ml")).toBe("1.2 L");
    expect(formatQuantity(-3, "piece")).toBe("-3 pcs");
    expect(formatQuantity(-1500, "g")).toBe("-1.5 kg");
  });
});

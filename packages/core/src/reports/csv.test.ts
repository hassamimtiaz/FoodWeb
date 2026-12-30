import { describe, expect, it } from "vitest";
import { csvCell, csvMoney, toCsv } from "./csv";

describe("csvCell", () => {
  it("writes plain text and numbers as they are", () => {
    expect(csvCell("Diner Burger")).toBe("Diner Burger");
    expect(csvCell(42)).toBe("42");
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(Number.NaN)).toBe("");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell("Fries, large")).toBe('"Fries, large"');
    expect(csvCell('The "big" one')).toBe('"The ""big"" one"');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
  });

  it("stops spreadsheets running text as a formula", () => {
    expect(csvCell("=HYPERLINK(\"http://x\")")).toBe("\"'=HYPERLINK(\"\"http://x\"\")\"");
    expect(csvCell("+92 300")).toBe("'+92 300");
    expect(csvCell("-5 sauce")).toBe("'-5 sauce");
    expect(csvCell("@sum")).toBe("'@sum");
    expect(csvCell("\tx")).toBe("'\tx");
    // Numbers are numbers, not text, so a negative amount stays a number.
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell("-12.50")).toBe("-12.50");
    expect(csvCell("-12.50abc")).toBe("'-12.50abc");
  });

  it("keeps non-English text", () => {
    expect(csvCell("انڈا شامی برگر")).toBe("انڈا شامی برگر");
  });
});

describe("toCsv", () => {
  it("starts with the byte order mark and uses CRLF line endings", () => {
    expect(toCsv(["a", "b"], [[1, "x,y"], [null, "z"]])).toBe('﻿a,b\r\n1,"x,y"\r\n,z\r\n');
  });
});

describe("csvMoney", () => {
  it("writes minor units as a decimal", () => {
    expect(csvMoney(50000)).toBe("500.00");
    expect(csvMoney(1205)).toBe("12.05");
    expect(csvMoney(0)).toBe("0.00");
    expect(csvMoney(-1250)).toBe("-12.50");
  });
});

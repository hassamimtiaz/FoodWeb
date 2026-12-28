import { describe, expect, it } from "vitest";
import { contrastRatio, defaultTheme, MIN_TEXT_CONTRAST, textOn, themeSchema, themeTokens, type ThemeInput } from "./theme";

const valid: ThemeInput = {
  brandName: "Test Grill",
  tagline: "Fresh off the grill",
  template: "modern",
  primaryColor: "#e3a008",
  secondaryColor: "#111111",
  backgroundColor: "#ffffff",
  font: "poppins",
  radius: "large",
};

const issues = (input: unknown) => {
  const r = themeSchema.safeParse(input);
  return r.success ? {} : Object.fromEntries(r.error.issues.map((i) => [i.path.join("."), i.message]));
};

describe("contrast", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrastRatio("#FFFFFF", "#FFFFFF")).toBeCloseTo(1, 5);
    expect(contrastRatio("#767676", "#FFFFFF")).toBeCloseTo(4.54, 2);
    expect(contrastRatio("#FFFFFF", "#767676")).toBe(contrastRatio("#767676", "#FFFFFF"));
  });

  it("picks white or black text, whichever reads better, always at least 4.5:1", () => {
    expect(textOn("#111111")).toBe("#FFFFFF");
    expect(textOn("#E3A008")).toBe("#000000"); // mustard takes black text
    for (const bg of ["#DC2626", "#0F766E", "#808080", "#FFFF00", "#2563EB", "#F97316"]) {
      expect(contrastRatio(bg, textOn(bg))).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
    }
  });
});

describe("themeSchema", () => {
  it("accepts a valid theme and normalises colours to upper case", () => {
    const r = themeSchema.parse(valid);
    expect(r).toEqual({ ...valid, schemaVersion: 1, primaryColor: "#E3A008", secondaryColor: "#111111", backgroundColor: "#FFFFFF" });
  });

  it("refuses text that is hard to read on the background", () => {
    expect(issues({ ...valid, secondaryColor: "#E3A008" }).secondaryColor).toMatch(/hard to read.*needs 4.5:1/);
    // Light text on a dark background is fine.
    expect(issues({ ...valid, secondaryColor: "#FAFAFA", backgroundColor: "#111111" })).toEqual({});
  });

  it("refuses colours that aren't six-digit hex", () => {
    for (const bad of ["red", "#FFF", "#GGGGGG", "rgb(0,0,0)", "#E3A008; background:url(x)", ""]) {
      expect(issues({ ...valid, primaryColor: bad }).primaryColor).toBe("Enter a colour like #E3A008.");
    }
  });

  it("only accepts listed fonts, corners and templates", () => {
    expect(issues({ ...valid, font: "Comic Sans" }).font).toBe("Choose a font from the list.");
    expect(issues({ ...valid, font: "toString" }).font).toBe("Choose a font from the list.");
    expect(issues({ ...valid, radius: "99px" }).radius).toBe("Choose a corner style from the list.");
    expect(issues({ ...valid, template: "custom" }).template).toBe("Choose a template from the list.");
  });

  it("limits text and drops unknown fields", () => {
    expect(issues({ ...valid, brandName: "  " }).brandName).toBe("Enter the name customers see.");
    expect(issues({ ...valid, brandName: "x".repeat(61) }).brandName).toBe("Use at most 60 characters.");
    expect(issues({ ...valid, tagline: "x".repeat(101) }).tagline).toBe("Use at most 100 characters.");
    const r = themeSchema.parse({ ...valid, css: "body{display:none}", script: "<script>" });
    expect(r).not.toHaveProperty("css");
    expect(r).not.toHaveProperty("script");
  });

  it("has defaults that pass its own rules", () => {
    expect(issues(defaultTheme("Test Cafe"))).toEqual({});
    expect(defaultTheme("   ").brandName).toBe("My restaurant");
    expect(defaultTheme("x".repeat(80)).brandName).toHaveLength(60);
  });
});

describe("themeTokens", () => {
  it("fills the design-system tokens from the theme", () => {
    const t = themeTokens(themeSchema.parse(valid));
    expect(t["--accent"]).toBe("#E3A008");
    expect(t["--accent-fg"]).toBe("#000000");
    expect(t["--ink"]).toBe("#111111");
    expect(t["--canvas"]).toBe("#FFFFFF");
    expect(t["--panel-fg"]).toBe("#FFFFFF");
    expect(t["--brand-radius"]).toBe("20px");
  });
});

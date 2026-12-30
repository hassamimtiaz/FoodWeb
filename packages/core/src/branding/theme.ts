// Branding theme rules (spec 7.4): the allowed values, validation and the CSS tokens a
// storefront or preview fills from a theme. No database or Node code, so forms and previews
// can use it in the browser (exported as @repo/core/branding-theme).
import { z } from "zod";

export const THEME_SCHEMA_VERSION = 1;

export const TEMPLATES = { modern: "Modern" } as const;
export type Template = keyof typeof TEMPLATES;

/** Fonts the storefront ships; anything else is refused (no external font URLs). */
export const FONTS = { inter: "Inter", poppins: "Poppins", montserrat: "Montserrat", lora: "Lora (serif)" } as const;
export type Font = keyof typeof FONTS;

export const RADII = { none: "Square", small: "Slightly rounded", medium: "Rounded", large: "Very rounded" } as const;
export type Radius = keyof typeof RADII;
export const RADIUS_PX: Record<Radius, string> = { none: "0px", small: "6px", medium: "12px", large: "20px" };

export const LIMITS = { brandName: 60, tagline: 100 } as const;
/** A cover photo is a wide banner: at least this wide, and wider than tall. */
export const MIN_COVER_WIDTH = 800;
/** WCAG 2.2 AA for normal text. */
export const MIN_TEXT_CONTRAST = 4.5;

export type Theme = {
  schemaVersion: 1;
  brandName: string;
  tagline: string;
  template: Template;
  /** Buttons and highlights. */
  primaryColor: string;
  /** Headings, body text and dark sections such as the header. */
  secondaryColor: string;
  /** Page background. */
  backgroundColor: string;
  font: Font;
  radius: Radius;
};

export const defaultTheme = (brandName: string): Theme => ({
  schemaVersion: THEME_SCHEMA_VERSION,
  brandName: brandName.trim().slice(0, LIMITS.brandName) || "My restaurant",
  tagline: "",
  template: "modern",
  primaryColor: "#0F766E",
  secondaryColor: "#1C1917",
  backgroundColor: "#FFFFFF",
  font: "inter",
  radius: "medium",
});

// ---------------------------------------------------------------------------
// Colour maths (WCAG 2.2 relative luminance and contrast ratio)
// ---------------------------------------------------------------------------

const HEX = /^#[0-9a-f]{6}$/i;
export const isHexColor = (value: string) => HEX.test(value);

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Contrast ratio from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE = "#FFFFFF";
const BLACK = "#000000";
/** White or black, whichever reads better on `background`. Always at least 4.5:1. */
export const textOn = (background: string) =>
  contrastRatio(background, WHITE) >= contrastRatio(background, BLACK) ? WHITE : BLACK;

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const color = (message: string) =>
  z.string().trim().regex(HEX, message).transform((v) => v.toUpperCase());

const keyOf = <T extends Record<string, string>>(values: T, message: string) =>
  z.string().refine((v): v is Extract<keyof T, string> => Object.hasOwn(values, v), message) as unknown as z.ZodType<Extract<keyof T, string>>;

const COLOR_MESSAGE = "Enter a colour like #E3A008.";

export const themeSchema = z
  .object({
    brandName: z.string().trim().min(1, "Enter the name customers see.").max(LIMITS.brandName, `Use at most ${LIMITS.brandName} characters.`),
    tagline: z.string().trim().max(LIMITS.tagline, `Use at most ${LIMITS.tagline} characters.`),
    template: keyOf(TEMPLATES, "Choose a template from the list."),
    primaryColor: color(COLOR_MESSAGE),
    secondaryColor: color(COLOR_MESSAGE),
    backgroundColor: color(COLOR_MESSAGE),
    font: keyOf(FONTS, "Choose a font from the list."),
    radius: keyOf(RADII, "Choose a corner style from the list."),
  })
  .superRefine((t, ctx) => {
    // Text is drawn in the secondary colour on the background; it must stay readable.
    if (contrastRatio(t.secondaryColor, t.backgroundColor) < MIN_TEXT_CONTRAST) {
      ctx.addIssue({
        code: "custom",
        path: ["secondaryColor"],
        message: `Text in this colour is hard to read on the background (${contrastRatio(t.secondaryColor, t.backgroundColor).toFixed(1)}:1; needs ${MIN_TEXT_CONTRAST}:1). Choose a darker or lighter colour.`,
      });
    }
  })
  .transform((t): Theme => ({ schemaVersion: THEME_SCHEMA_VERSION, ...t }));

export type ThemeInput = z.input<typeof themeSchema>;

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

/**
 * Design-system tokens filled from a validated theme (see components/ui/README.md,
 * "Storefronts"). Set them on a storefront's or preview's root element; components inside
 * then use the brand's colours. Text colours are chosen to meet WCAG AA.
 */
export function themeTokens(theme: Theme): Record<string, string> {
  const { primaryColor: primary, secondaryColor: text, backgroundColor: bg } = theme;
  return {
    "--canvas": bg,
    "--surface": bg,
    "--subtle": `color-mix(in srgb, ${text} 5%, ${bg})`,
    "--line": `color-mix(in srgb, ${text} 14%, ${bg})`,
    "--line-strong": `color-mix(in srgb, ${text} 28%, ${bg})`,
    "--ink": text,
    "--ink-muted": text,
    "--ink-faint": text,
    "--accent": primary,
    "--accent-hover": `color-mix(in srgb, ${primary} 88%, ${textOn(primary)})`,
    "--accent-fg": textOn(primary),
    "--panel": text,
    "--panel-fg": textOn(text),
    "--brand-radius": RADIUS_PX[theme.radius],
  };
}

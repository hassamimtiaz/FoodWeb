import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Raw Tailwind palette classes (bg-red-500, text-white, ...) and hex colors in markup.
const PALETTE_CLASS =
  "/(^|[\\s:])-?(bg|text|border|ring|outline|fill|stroke|from|via|to|divide|placeholder|decoration|shadow|caret|accent)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white)(-[0-9]{2,3})?([\\s/]|$)/";
const HEX_COLOR = "/#[0-9a-fA-F]{3,8}([^0-9a-zA-Z]|$)/";
const COLOR_MESSAGE =
  "Use design-system color tokens (bg-surface, text-ink-muted, bg-accent, ...), not raw colors. See components/ui/README.md.";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // ADR-018: redirect() inside a server action renders the destination in the same
    // request, skipping proxy.ts and its host rewrite. Return { redirectTo } instead.
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "Program:has(> ExpressionStatement[directive='use server']) ImportDeclaration[source.value='next/navigation'] ImportSpecifier[imported.name=/^(redirect|permanentRedirect)$/]",
          message:
            "Don't redirect() in a server action: it skips proxy.ts (ADR-018). Return { redirectTo } and navigate on the client.",
        },
        // Design system (components/ui/README.md): colors come from semantic tokens only,
        // so both themes stay correct. Tailwind's palette is also switched off in CSS.
        {
          selector: `Literal[value=${PALETTE_CLASS}], TemplateElement[value.raw=${PALETTE_CLASS}]`,
          message: COLOR_MESSAGE,
        },
        {
          selector: `Literal[value=${HEX_COLOR}], TemplateElement[value.raw=${HEX_COLOR}]`,
          message: COLOR_MESSAGE,
        },
      ],
    },
  },
  // Browser tests type colour codes into forms as test data; they render no markup, so the
  // colour rules above (and the server-action rule) don't apply to them.
  {
    files: ["e2e/**"],
    rules: { "no-restricted-syntax": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;

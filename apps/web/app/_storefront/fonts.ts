import { Inter, Lora, Montserrat, Poppins } from "next/font/google";
import type { Font } from "@repo/core/branding-theme";

// The storefront's allowed fonts (spec 7.4), self-hosted by next/font: no request goes to
// Google from the browser. Used by storefronts and the branding preview.
const inter = Inter({ subsets: ["latin"], display: "swap" });
const poppins = Poppins({ subsets: ["latin"], weight: ["400", "600", "700"], display: "swap" });
const montserrat = Montserrat({ subsets: ["latin"], display: "swap" });
const lora = Lora({ subsets: ["latin"], display: "swap" });

export const FONT_FAMILY: Record<Font, string> = {
  inter: inter.style.fontFamily,
  poppins: poppins.style.fontFamily,
  montserrat: montserrat.style.fontFamily,
  lora: lora.style.fontFamily,
};

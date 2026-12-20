"use client";

/**
 * Light, dark or system theme (tokens in app/globals.css). The choice lives in localStorage;
 * <html data-theme="light|dark"> holds the resolved theme. This script runs inline in <head>
 * before the page paints, so pages never flash the wrong theme, and in system mode it
 * follows OS changes live. Render it once, in the root layout's <head>.
 *
 * The type switch follows the Next.js guide "Preventing flash before hydration": the script
 * runs from the server HTML, and React doesn't warn about rendering a <script> in the browser.
 */
export type ThemeChoice = "light" | "dark" | "system";

export const THEME_KEY = "theme";
export const THEME_EVENT = "themechange";

const SCRIPT = `(function(){try{var k="${THEME_KEY}",d=document.documentElement,m=matchMedia("(prefers-color-scheme: dark)");function a(){var t=null;try{t=localStorage.getItem(k)}catch(e){}if(t!=="light"&&t!=="dark")t=m.matches?"dark":"light";d.dataset.theme=t}a();m.addEventListener("change",a);addEventListener("${THEME_EVENT}",a);addEventListener("storage",function(e){if(e.key===k)a()})}catch(e){}})()`;

export function ThemeScript() {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: SCRIPT }}
    />
  );
}

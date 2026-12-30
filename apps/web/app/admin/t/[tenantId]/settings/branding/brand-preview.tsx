"use client";

import type { CSSProperties } from "react";
import { themeTokens, type Theme } from "@repo/core/branding-theme";
import { FONT_FAMILY } from "@/app/_storefront/fonts";

/**
 * A small storefront mock-up in the brand's colours, font and corners. It fills the
 * design-system tokens from the theme (components/ui/README.md, "Storefronts"), so it looks the
 * same in the admin's light and dark modes.
 */
export function BrandPreview({ theme, logoUrl, coverUrl }: { theme: Theme; logoUrl: string | null; coverUrl: string | null }) {
  const style = { ...themeTokens(theme), fontFamily: FONT_FAMILY[theme.font] } as CSSProperties;
  const corner = { borderRadius: "var(--brand-radius)" };
  return (
    <div style={style} className="overflow-hidden rounded-card border border-line bg-canvas text-ink" aria-label="Storefront preview" role="img">
      <div className="flex items-center gap-3 bg-panel px-4 py-3 text-panel-fg">
        {logoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoUrl} alt="" className="h-8 w-auto max-w-24 object-contain" />
        ) : (
          <span className="grid size-8 place-items-center bg-accent text-sm font-bold text-accent-fg" style={corner}>
            {theme.brandName.trim().charAt(0).toUpperCase() || "?"}
          </span>
        )}
        <span className="truncate font-semibold">{theme.brandName || "Your business"}</span>
      </div>
      <div className="relative isolate overflow-hidden bg-panel px-4 pt-10 pb-4 text-panel-fg">
        {coverUrl ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={coverUrl} alt="" className="absolute inset-0 -z-10 size-full object-cover" />
            <div className="absolute inset-0 -z-10 bg-linear-to-t from-panel via-panel/70 to-panel/10" />
          </>
        ) : (
          <div className="absolute -top-16 -right-10 -z-10 size-40 rounded-full bg-accent/35 blur-2xl" />
        )}
        <p className="text-lg font-extrabold">{theme.brandName || "Your business"}</p>
        {theme.tagline && <p className="mt-0.5 text-sm opacity-90">{theme.tagline}</p>}
        <span className="mt-3 inline-block rounded-full bg-accent px-2.5 py-0.5 text-xs font-bold text-accent-fg">Open now</span>
      </div>
      <div className="space-y-4 p-4">
        <div className="flex items-center justify-between gap-3 border border-line bg-surface p-3" style={corner}>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">Sample item</p>
            <p className="text-sm">Example price</p>
          </div>
          <span className="shrink-0 bg-accent px-3 py-1.5 text-sm font-semibold text-accent-fg" style={corner}>Add</span>
        </div>
      </div>
    </div>
  );
}

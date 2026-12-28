import type { CSSProperties, ReactNode } from "react";
import type { PublicBranch, PublicItem, Storefront } from "@repo/core";
import { themeTokens, type Theme } from "@repo/core/branding-theme";
import { WEEKDAY_NAMES, addDays, localTime, openState } from "@repo/core/hours";
import { describeSelectionRule } from "@repo/core/menu-rules";
import { formatMoney } from "@repo/core/money";
import { cn } from "@/components/ui";
import { AddToCart } from "./add-to-cart";
import { CartBar } from "./cart-bar";
import { FONT_FAMILY } from "./fonts";

// The "modern" storefront template (spec 13.3): configuration-driven, no per-restaurant code.
// It fills the design-system tokens from the theme (components/ui/README.md, "Storefronts"),
// so brand colours arrive as data and contrast was checked when the branding was saved.

const corner: CSSProperties = { borderRadius: "var(--brand-radius)" };

/** Root element carrying the brand's colours, font and corners. */
export function BrandFrame({ theme, className, children }: { theme: Theme; className?: string; children: ReactNode }) {
  const style = { ...themeTokens(theme), fontFamily: FONT_FAMILY[theme.font] } as CSSProperties;
  return <div style={style} className={cn("bg-canvas text-ink", className)}>{children}</div>;
}

export function BrandHeader({ theme, logoUrl }: { theme: Theme; logoUrl?: string }) {
  return (
    <header className="bg-panel text-panel-fg">
      <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-4 sm:px-6">
        {logoUrl ? (
          // A plain <img>: the link is short-lived and signed.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={logoUrl} alt={`${theme.brandName} logo`} className="h-10 w-auto max-w-32 object-contain" />
        ) : (
          <span aria-hidden="true" className="grid size-10 place-items-center bg-accent text-lg font-bold text-accent-fg" style={corner}>
            {theme.brandName.charAt(0).toUpperCase()}
          </span>
        )}
        <span className="truncate text-lg font-semibold">{theme.brandName}</span>
      </div>
    </header>
  );
}

/** Open/closed in words, in the business's time zone. */
function branchStatus(branch: PublicBranch, timeZone: string, now: Date): { text: string; open: boolean } {
  if (branch.hours.length === 0) return { text: "Opening hours coming soon", open: false };
  const state = openState(branch.hours, branch.closures, now, timeZone);
  if (state.open) return { text: branch.orderingPaused ? `Open until ${state.closes.time} · not taking online orders right now` : `Open now · until ${state.closes.time}`, open: !branch.orderingPaused };
  if (!state.opens) return { text: "Closed", open: false };
  const today = localTime(now, timeZone).date;
  const day = state.opens.date === today ? "" : state.opens.date === addDays(today, 1) ? "tomorrow " : `${WEEKDAY_NAMES[state.opens.weekday]} `;
  return { text: `Closed · opens ${day}${state.opens.time}`, open: false };
}

function priceText(item: PublicItem, currency: string): string {
  if (item.sizes.length === 0) return formatMoney(item.priceMinor, currency);
  const prices = item.sizes.map((s) => s.priceMinor);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  return low === high ? formatMoney(low, currency) : `From ${formatMoney(low, currency)}`;
}

function ItemCard({ item, currency, imageUrl, maxQuantity }: { item: PublicItem; currency: string; imageUrl?: string; maxQuantity?: number }) {
  return (
    <article className={cn("flex gap-4 border border-line bg-surface p-4", !item.available && "opacity-70")} style={corner} aria-label={item.name}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 className="font-semibold">{item.name}</h3>
          <p className="font-semibold tabular-nums">{priceText(item, currency)}</p>
        </div>
        {!item.available && (
          <p className="mt-1 inline-block border border-line-strong px-2 py-0.5 text-xs font-semibold" style={corner}>Sold out</p>
        )}
        {item.description && <p className="mt-1 text-sm leading-relaxed">{item.description}</p>}
        {item.sizes.length > 0 && (
          <p className="mt-2 text-sm">
            {item.sizes.map((s) => `${s.name} ${formatMoney(s.priceMinor, currency)}`).join(" · ")}
          </p>
        )}
        {item.optionGroups.map((g) => (
          <p key={g.id} className="mt-1 text-sm">
            <span className="font-medium">{g.name}</span> ({describeSelectionRule(g.minSelections, g.maxSelections).toLowerCase()}):{" "}
            {g.options.map((o) => (o.priceDeltaMinor > 0 ? `${o.name} +${formatMoney(o.priceDeltaMinor, currency)}` : o.name)).join(", ")}
          </p>
        ))}
        {maxQuantity !== undefined && item.available && (
          <div className="mt-3"><AddToCart item={item} currency={currency} maxQuantity={maxQuantity} /></div>
        )}
      </div>
      {imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt="" loading="lazy" className="size-24 shrink-0 bg-subtle object-cover sm:size-28" style={corner} />
      )}
    </article>
  );
}

function Contact({ storefront }: { storefront: Storefront }) {
  const { phone, whatsapp, email, address } = storefront.contact;
  const digits = (n: string) => n.replace(/\D/g, "");
  const links = [
    phone && { href: `tel:${phone.replace(/[^\d+]/g, "")}`, label: `Call ${phone}` },
    whatsapp && { href: `https://wa.me/${digits(whatsapp)}`, label: "WhatsApp" },
    email && { href: `mailto:${email}`, label: email },
  ].filter(Boolean) as { href: string; label: string }[];
  if (links.length === 0 && !address) return null;
  return (
    <footer className="border-t border-line">
      <div className="mx-auto max-w-5xl space-y-3 px-4 py-8 text-sm sm:px-6">
        <h2 className="font-semibold">Contact</h2>
        {address && <p className="whitespace-pre-line">{address}</p>}
        {links.length > 0 && (
          <ul className="flex flex-wrap gap-2">
            {links.map((l) => (
              <li key={l.href}>
                <a href={l.href} className="inline-block border border-line-strong px-3 py-1.5 font-medium underline-offset-2 hover:underline" style={corner}
                  {...(l.href.startsWith("https:") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </footer>
  );
}

/** A restaurant's public page: identity, branch status, menu and contact details. */
export function StorefrontView({ storefront, imageUrl, now = new Date(), ordering }: {
  storefront: Storefront;
  /** The link for an image id, or undefined to leave the image out. */
  imageUrl: (assetId: string) => string | undefined;
  now?: Date;
  /** Set on the live storefront: Add buttons and the cart. Left out in the staff preview. */
  ordering?: { maxQuantity: number };
}) {
  const { theme, currency, timeZone } = storefront;
  return (
    <BrandFrame theme={theme} className="flex min-h-dvh flex-1 flex-col">
      <BrandHeader theme={theme} logoUrl={storefront.logoAssetId ? imageUrl(storefront.logoAssetId) : undefined} />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{theme.brandName}</h1>
        {theme.tagline && <p className="mt-2 text-lg">{theme.tagline}</p>}

        <section aria-label="Branches" className="mt-6 grid gap-3 sm:grid-cols-2">
          {storefront.branches.map((b) => {
            const status = branchStatus(b, timeZone, now);
            return (
              <div key={b.id} className="border border-line bg-surface p-4" style={corner}>
                {storefront.branches.length > 1 && <h2 className="font-semibold">{b.name}</h2>}
                <p className="flex items-center gap-2 text-sm font-semibold">
                  <span aria-hidden="true" className={cn("size-2 rounded-full", status.open ? "bg-accent" : "bg-line-strong")} />
                  {status.text}
                </p>
                {b.address && <p className="mt-1 text-sm whitespace-pre-line">{b.address}</p>}
                <p className="mt-2 text-sm">
                  {[
                    b.pickupEnabled && "Pickup",
                    b.deliveryEnabled && (b.deliveryFeeMinor > 0 ? `Delivery ${formatMoney(b.deliveryFeeMinor, currency)}` : "Free delivery"),
                    b.minOrderMinor > 0 && `Minimum order ${formatMoney(b.minOrderMinor, currency)}`,
                  ].filter(Boolean).join(" · ")}
                </p>
              </div>
            );
          })}
        </section>

        {storefront.menu.length === 0 ? (
          <p className="mt-12 text-center">The menu is coming soon.</p>
        ) : (
          <>
            <nav aria-label="Menu categories" className="sticky top-0 z-10 -mx-4 mt-8 flex gap-2 overflow-x-auto border-b border-line bg-canvas px-4 py-3 sm:-mx-6 sm:px-6">
              {storefront.menu.map((c) => (
                <a key={c.id} href={`#${c.slug}`} className="shrink-0 border border-line-strong px-3 py-1.5 text-sm font-medium whitespace-nowrap hover:bg-subtle" style={corner}>
                  {c.name}
                </a>
              ))}
            </nav>
            {storefront.menu.map((c) => (
              <section key={c.id} id={c.slug} aria-labelledby={`cat-${c.id}`} className="scroll-mt-20 pt-8">
                <h2 id={`cat-${c.id}`} className="mb-4 text-xl font-bold">{c.name}</h2>
                <div className="grid gap-3 md:grid-cols-2">
                  {c.items.map((item) => (
                    <ItemCard key={item.id} item={item} currency={currency} imageUrl={item.imageAssetId ? imageUrl(item.imageAssetId) : undefined} maxQuantity={ordering?.maxQuantity} />
                  ))}
                </div>
              </section>
            ))}
          </>
        )}
      </main>
      <Contact storefront={storefront} />
      {ordering && <CartBar currency={currency} />}
    </BrandFrame>
  );
}

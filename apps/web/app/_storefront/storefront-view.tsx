import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import type { PublicBranch, Storefront } from "@repo/core";
import { themeTokens, type Theme } from "@repo/core/branding-theme";
import { WEEKDAYS, WEEKDAY_NAMES, addDays, localTime, openState } from "@repo/core/hours";
import { formatMoney } from "@repo/core/money";
import {
  BagIcon, ClockIcon, MailIcon, MapPinIcon, PhoneIcon, ScooterIcon, WhatsAppIcon, cn,
} from "@/components/ui";
import { brandButton } from "./brand-button";
import { CartBar, CartButton, CartPanel, LastOrderLink } from "./cart-panel";
import { FONT_FAMILY } from "./fonts";
import { MenuBrowser } from "./menu-browser";

// The "modern" storefront template (spec 13.3): configuration-driven, no per-restaurant code.
// It fills the design-system tokens from the theme (components/ui/README.md, "Storefronts"),
// so brand colours arrive as data and contrast was checked when the branding was saved.

/** Root element carrying the brand's colours, font and corners. */
export function BrandFrame({ theme, className, children }: { theme: Theme; className?: string; children: ReactNode }) {
  const style = { ...themeTokens(theme), fontFamily: FONT_FAMILY[theme.font] } as CSSProperties;
  return <div style={style} className={cn("bg-canvas text-ink antialiased", className)}>{children}</div>;
}

function Monogram({ theme, className }: { theme: Theme; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("grid place-items-center rounded-(--brand-radius) bg-accent font-extrabold text-accent-fg", className)}>
      {theme.brandName.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}

/**
 * The bar at the top of every storefront page: logo and name (a link home, except in the
 * staff preview), and on the menu page the open status and the cart.
 */
export function BrandHeader({ theme, logoUrl, homeHref = "/", status, cart = false }: {
  theme: Theme;
  logoUrl?: string;
  /** Null in the staff preview, where "/" is the admin. */
  homeHref?: string | null;
  status?: { short: string; open: boolean };
  cart?: boolean;
}) {
  const identity = (
    <>
      {logoUrl ? (
        // A plain <img>: the link is short-lived and signed.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={logoUrl} alt={`${theme.brandName} logo`} className="h-10 w-auto max-w-28 rounded-(--brand-radius) object-contain" />
      ) : (
        <Monogram theme={theme} className="size-10 text-lg" />
      )}
      <span className="truncate text-lg font-bold tracking-tight">{theme.brandName}</span>
    </>
  );
  return (
    <header className="sticky top-0 z-30 bg-panel text-panel-fg shadow-sm">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
        {homeHref ? (
          <Link href={homeHref} className="flex min-w-0 items-center gap-3">{identity}</Link>
        ) : (
          <div className="flex min-w-0 items-center gap-3">{identity}</div>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-3">
          {status && <StatusPill status={status} className="hidden sm:inline-flex" />}
          {cart && <LastOrderLink className="hidden text-panel-fg sm:inline" />}
          {cart && <CartButton />}
        </div>
      </div>
    </header>
  );
}

function StatusPill({ status, className }: { status: { short: string; open: boolean }; className?: string }) {
  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold",
      status.open ? "bg-accent text-accent-fg" : "bg-panel-fg/15 text-panel-fg",
      className,
    )}>
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", status.open ? "bg-accent-fg" : "bg-panel-fg/60")} />
      {status.short}
    </span>
  );
}

type BranchStatus = {
  /** For the branch card, e.g. "Open now · until 23:00". */
  text: string;
  /** For pills, e.g. "Open now" or "Closed". */
  short: string;
  /** Taking online orders right now. */
  open: boolean;
  /** When it opens next in words ("today at 17:00"), when closed. */
  next: string | null;
};

/** Open/closed in words, in the business's time zone. */
function branchStatus(branch: PublicBranch, timeZone: string, now: Date): BranchStatus {
  if (branch.hours.length === 0) return { text: "Opening hours coming soon", short: "Closed", open: false, next: null };
  const state = openState(branch.hours, branch.closures, now, timeZone);
  if (state.open) {
    return branch.orderingPaused
      ? { text: `Open until ${state.closes.time} · not taking online orders right now`, short: "Orders paused", open: false, next: null }
      : { text: `Open now · until ${state.closes.time}`, short: "Open now", open: true, next: null };
  }
  if (!state.opens) return { text: "Closed", short: "Closed", open: false, next: null };
  const today = localTime(now, timeZone).date;
  const day = state.opens.date === today ? "today" : state.opens.date === addDays(today, 1) ? "tomorrow" : WEEKDAY_NAMES[state.opens.weekday];
  return { text: `Closed · opens ${day === "today" ? "" : `${day} `}${state.opens.time}`, short: "Closed", open: false, next: `${day} at ${state.opens.time}` };
}

const slotsText = (branch: PublicBranch, weekday: number) => {
  const slots = branch.hours.filter((h) => h.weekday === weekday);
  return slots.length ? slots.map((s) => `${s.opens}–${s.closes}`).join(", ") : "Closed";
};

const mapsUrl = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
/** wa.me wants the international number as digits only: "+92 300…" or "0092 300…" -> "92300…". */
const whatsappUrl = (n: string) => `https://wa.me/${n.replace(/\D/g, "").replace(/^00/, "")}`;
const telUrl = (n: string) => `tel:${n.replace(/[^\d+]/g, "")}`;
const external = { target: "_blank", rel: "noopener noreferrer" } as const;

function fulfilmentChips(branches: PublicBranch[], currency: string): string[] {
  if (branches.length !== 1) {
    return [branches.some((b) => b.pickupEnabled) && "Pickup", branches.some((b) => b.deliveryEnabled) && "Delivery"].filter(Boolean) as string[];
  }
  const b = branches[0]!;
  return [
    b.pickupEnabled && "Pickup",
    b.deliveryEnabled && (b.deliveryFeeMinor > 0 ? `Delivery ${formatMoney(b.deliveryFeeMinor, currency)}` : "Free delivery"),
    b.minOrderMinor > 0 && `Min. order ${formatMoney(b.minOrderMinor, currency)}`,
  ].filter(Boolean) as string[];
}

function Hero({ storefront, logoUrl, coverUrl, status }: {
  storefront: Storefront; logoUrl?: string; coverUrl?: string; status: { short: string; open: boolean };
}) {
  const { theme } = storefront;
  const { phone, whatsapp } = storefront.contact;
  return (
    <section aria-label={`About ${theme.brandName}`} className="relative isolate overflow-hidden bg-panel text-panel-fg">
      {coverUrl ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link */}
          <img src={coverUrl} alt="" className="absolute inset-0 -z-10 size-full object-cover" />
          <div aria-hidden="true" className="absolute inset-0 -z-10 bg-linear-to-t from-panel via-panel/70 to-panel/10" />
        </>
      ) : (
        <div aria-hidden="true" className="absolute inset-0 -z-10">
          <div className="absolute -top-32 -right-24 size-[30rem] rounded-full bg-accent/35 blur-3xl" />
          <div className="absolute -bottom-40 -left-24 size-96 rounded-full bg-accent/20 blur-3xl" />
          <div className="absolute inset-0 opacity-[0.07] [background-image:radial-gradient(currentColor_1px,transparent_1px)] [background-size:22px_22px]" />
        </div>
      )}
      <div className={cn("mx-auto max-w-6xl px-4 sm:px-6", coverUrl ? "pt-40 pb-10 sm:pt-56 sm:pb-14" : "py-12 sm:py-20")}>
        <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:gap-6">
          {logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt="" className="size-20 shrink-0 rounded-[calc(var(--brand-radius)+4px)] bg-canvas object-contain p-2 shadow-lg ring-4 ring-panel-fg/10 sm:size-28" />
          ) : (
            <Monogram theme={theme} className="size-20 text-4xl shadow-lg ring-4 ring-panel-fg/10 sm:size-28 sm:text-5xl" />
          )}
          <div className="min-w-0">
            <h1 className="text-4xl font-extrabold tracking-tight text-balance sm:text-6xl">{theme.brandName}</h1>
            {theme.tagline && <p className="mt-2 max-w-2xl text-lg text-balance opacity-90 sm:text-xl">{theme.tagline}</p>}
          </div>
        </div>
        <ul className="mt-6 flex flex-wrap gap-2 text-sm font-semibold" aria-label="At a glance">
          <li><StatusPill status={status} className="px-3.5 py-1.5 text-sm" /></li>
          {fulfilmentChips(storefront.branches, storefront.currency).map((c) => (
            <li key={c} className="rounded-full bg-panel-fg/15 px-3.5 py-1.5 backdrop-blur">{c}</li>
          ))}
        </ul>
        <div className="mt-7 flex flex-wrap gap-3">
          {storefront.menu.length > 0 && <a href="#menu" className={brandButton("primary", "px-6 py-3 text-base")}>See the menu</a>}
          {phone && (
            <a href={telUrl(phone)} className={brandButton("onPanel", "px-5 py-3 text-base")}>
              <PhoneIcon className="size-5" /> Call us
            </a>
          )}
          {whatsapp && (
            <a href={whatsappUrl(whatsapp)} {...external} className={brandButton("onPanel", "px-5 py-3 text-base")}>
              <WhatsAppIcon className="size-5" /> WhatsApp
            </a>
          )}
        </div>
      </div>
    </section>
  );
}

function BranchCard({ branch, status, storefront, now, showName }: {
  branch: PublicBranch; status: BranchStatus; storefront: Storefront; now: Date; showName: boolean;
}) {
  const today = localTime(now, storefront.timeZone).weekday;
  const address = branch.address ?? storefront.contact.address;
  return (
    <div className="rounded-[calc(var(--brand-radius)+4px)] border border-line bg-surface p-5 shadow-sm">
      {showName && <h2 className="mb-2 text-lg font-bold">{branch.name}</h2>}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-subtle"><ClockIcon className="size-5" /></span>
          <div className="min-w-0 text-sm">
            <p className="flex items-center gap-2 font-bold">
              <span aria-hidden="true" className={cn("size-2 rounded-full", status.open ? "bg-accent" : "bg-line-strong")} />
              {status.text}
            </p>
            {branch.hours.length > 0 && <p className="mt-0.5 opacity-75">Today: {slotsText(branch, today)}</p>}
            {branch.hours.length > 0 && (
              <details className="group mt-1">
                <summary className="cursor-pointer font-semibold underline-offset-4 hover:underline">See all opening hours</summary>
                <table className="mt-2 w-full max-w-xs text-sm">
                  <tbody>
                    {WEEKDAYS.map((d) => (
                      <tr key={d} className={cn(d === today && "font-bold")}>
                        <th scope="row" className="py-0.5 pr-4 text-left font-[inherit]">{WEEKDAY_NAMES[d]}</th>
                        <td className="py-0.5 text-right tabular-nums">{slotsText(branch, d)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </details>
            )}
          </div>
        </div>
        {address && (
          <div className="flex gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-full bg-subtle"><MapPinIcon className="size-5" /></span>
            <div className="min-w-0 text-sm">
              <p className="whitespace-pre-line">{address}</p>
              <a href={mapsUrl(address)} {...external} className="mt-1 inline-block font-semibold underline-offset-4 hover:underline">Get directions</a>
            </div>
          </div>
        )}
      </div>
      <div className="mt-4 flex flex-wrap gap-2 border-t border-line pt-4 text-sm">
        {branch.pickupEnabled && <span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-3 py-1 font-semibold"><BagIcon className="size-4" /> Pickup</span>}
        {branch.deliveryEnabled && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-3 py-1 font-semibold">
            <ScooterIcon className="size-4" /> {branch.deliveryFeeMinor > 0 ? `Delivery ${formatMoney(branch.deliveryFeeMinor, storefront.currency)}` : "Free delivery"}
          </span>
        )}
        {branch.minOrderMinor > 0 && <span className="rounded-full bg-subtle px-3 py-1 font-semibold">Minimum order {formatMoney(branch.minOrderMinor, storefront.currency)}</span>}
      </div>
    </div>
  );
}

function contactLinks(storefront: Storefront) {
  const { phone, whatsapp, email } = storefront.contact;
  return [
    phone && { href: telUrl(phone), title: "Call", value: phone, icon: PhoneIcon, external: false },
    whatsapp && { href: whatsappUrl(whatsapp), title: "WhatsApp", value: whatsapp, icon: WhatsAppIcon, external: true },
    email && { href: `mailto:${email}`, title: "Email", value: email, icon: MailIcon, external: false },
  ].filter(Boolean) as { href: string; title: string; value: string; icon: typeof PhoneIcon; external: boolean }[];
}

function Footer({ storefront, logoUrl, now }: { storefront: Storefront; logoUrl?: string; now: Date }) {
  const { theme } = storefront;
  const links = contactLinks(storefront);
  const branch = storefront.branches[0];
  const today = localTime(now, storefront.timeZone).weekday;
  const address = storefront.contact.address ?? branch?.address;
  return (
    <footer className="mt-16 bg-panel text-panel-fg">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-3">
        <div>
          <div className="flex items-center gap-3">
            {logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logoUrl} alt="" className="size-12 rounded-(--brand-radius) bg-canvas object-contain p-1" />
            ) : (
              <Monogram theme={theme} className="size-12 text-xl" />
            )}
            <p className="text-xl font-bold">{theme.brandName}</p>
          </div>
          {theme.tagline && <p className="mt-3 text-sm opacity-80">{theme.tagline}</p>}
        </div>
        {(address || (branch && branch.hours.length > 0)) && (
          <div className="text-sm">
            <h2 className="mb-3 text-sm font-bold tracking-wider uppercase opacity-70">Visit us</h2>
            {address && (
              <a href={mapsUrl(address)} {...external} className="group flex items-start gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-panel-fg/10"><MapPinIcon className="size-4" /></span>
                <span className="pt-2 whitespace-pre-line underline-offset-4 group-hover:underline">{address}</span>
              </a>
            )}
            {branch && branch.hours.length > 0 && (
              <ul className="mt-3 space-y-0.5">
                {WEEKDAYS.map((d) => (
                  <li key={d} className={cn("flex justify-between gap-4", d === today ? "font-bold" : "opacity-80")}>
                    <span>{WEEKDAY_NAMES[d]}</span><span className="tabular-nums">{slotsText(branch, d)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {links.length > 0 && (
          <div className="text-sm">
            <h2 className="mb-3 text-sm font-bold tracking-wider uppercase opacity-70">Contact</h2>
            <ul className="space-y-3">
              {links.map((l) => (
                <li key={l.href}>
                  <a href={l.href} {...(l.external ? external : {})} className="group flex items-center gap-3">
                    <span className="grid size-9 shrink-0 place-items-center rounded-full bg-panel-fg/10 transition-colors group-hover:bg-panel-fg/20">
                      <l.icon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs opacity-70">{l.title}</span>
                      <span className="block font-semibold break-all underline-offset-4 group-hover:underline">{l.value}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      <div className="border-t border-panel-fg/15">
        <p className="mx-auto max-w-6xl px-4 py-5 text-xs opacity-70 sm:px-6">© {localTime(now, storefront.timeZone).date.slice(0, 4)} {theme.brandName}</p>
      </div>
    </footer>
  );
}

/** A restaurant's public page: identity, branch status, menu, cart and contact details. */
export function StorefrontView({ storefront, imageUrl, now = new Date(), ordering, homeHref = "/" }: {
  storefront: Storefront;
  /** The link for an image id, or undefined to leave the image out. */
  imageUrl: (assetId: string) => string | undefined;
  now?: Date;
  /** Set on the live storefront: Add buttons and the cart. Left out in the staff preview. */
  ordering?: { maxQuantity: number };
  homeHref?: string | null;
}) {
  const { theme, currency, timeZone } = storefront;
  const logoUrl = storefront.logoAssetId ? imageUrl(storefront.logoAssetId) : undefined;
  const coverUrl = storefront.coverAssetId ? imageUrl(storefront.coverAssetId) : undefined;
  const statuses = storefront.branches.map((b) => branchStatus(b, timeZone, now));
  const anyOpen = statuses.some((s) => s.open);
  const paused = !anyOpen && statuses.some((s) => s.short === "Orders paused");
  const overall = anyOpen ? { short: "Open now", open: true } : { short: paused ? "Orders paused" : "Closed", open: false };
  const next = statuses.find((s) => s.next)?.next ?? null;
  const closedText = anyOpen ? null : paused
    ? "We're not taking online orders right now. Please check back soon."
    : `We're closed right now.${next ? ` Ordering opens ${next}.` : ""}`;

  const images: Record<string, string> = {};
  for (const c of storefront.menu) for (const i of c.items) {
    const url = i.imageAssetId ? imageUrl(i.imageAssetId) : undefined;
    if (i.imageAssetId && url) images[i.imageAssetId] = url;
  }

  return (
    <BrandFrame theme={theme} className="flex min-h-dvh flex-1 flex-col">
      <BrandHeader theme={theme} logoUrl={logoUrl} homeHref={homeHref} status={overall} cart={!!ordering} />
      <Hero storefront={storefront} logoUrl={logoUrl} coverUrl={coverUrl} status={overall} />

      {ordering && closedText && (
        <div role="status" className="border-b border-line bg-subtle">
          <p className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-3 text-sm font-semibold sm:px-6">
            <ClockIcon className="size-4 shrink-0" /> {closedText} You can still look at the menu.
          </p>
        </div>
      )}

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6">
        <section aria-label="Branches" className="mt-6 grid gap-4">
          {storefront.branches.map((b, i) => (
            <BranchCard key={b.id} branch={b} status={statuses[i]!} storefront={storefront} now={now} showName={storefront.branches.length > 1} />
          ))}
        </section>
        {ordering && <LastOrderLink className="mt-4 inline-block sm:hidden" />}

        {storefront.menu.length === 0 ? (
          <p className="py-20 text-center text-lg font-semibold">The menu is coming soon.</p>
        ) : (
          <div className={cn("mt-8 grid items-start gap-8", ordering && "lg:grid-cols-[minmax(0,1fr)_20rem]")}>
            <MenuBrowser
              menu={storefront.menu}
              currency={currency}
              images={images}
              ordering={ordering ? { maxQuantity: ordering.maxQuantity, closedText } : undefined}
            />
            {ordering && (
              <aside className="sticky top-20 hidden lg:block">
                <CartPanel currency={currency} maxQuantity={ordering.maxQuantity} />
              </aside>
            )}
          </div>
        )}
      </main>

      <Footer storefront={storefront} logoUrl={logoUrl} now={now} />
      {ordering && <CartBar currency={currency} />}
    </BrandFrame>
  );
}

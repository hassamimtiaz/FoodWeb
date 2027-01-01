"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Merchandising, PublicCategory, PublicItem } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { SearchIcon, StarIcon, TagIcon, XIcon, cn } from "@/components/ui";
import { AddToCart } from "./add-to-cart";
import { ItemBadges } from "./badges";
import { OrderAgain } from "./order-again";

export type MenuOrdering = { maxQuantity: number; closedText: string | null };

export function priceText(item: PublicItem, currency: string): string {
  if (item.sizes.length === 0) return formatMoney(item.priceMinor, currency);
  const prices = item.sizes.map((s) => s.priceMinor);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  return low === high ? formatMoney(low, currency) : `From ${formatMoney(low, currency)}`;
}

const matches = (item: PublicItem, q: string) =>
  item.name.toLowerCase().includes(q) || (item.description ?? "").toLowerCase().includes(q);

/**
 * The storefront's menu area: "Order again", category tiles, Best sellers and Deals (what the
 * owner chose to promote, ADR-025), then the full menu with search and category tabs that
 * follow the scroll. Images come as ready-made links (the storefront's /media route, or
 * signed links in the staff preview).
 */
export function MenuBrowser({ menu, currency, images, ordering, merchandising }: {
  menu: PublicCategory[];
  currency: string;
  images: Record<string, string>;
  /** Set on the live storefront; left out in the staff preview (no ordering). */
  ordering?: MenuOrdering;
  merchandising: Merchandising;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(menu[0]?.id ?? "");
  const tabs = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();

  const shown = useMemo(
    () => (q ? menu.map((c) => ({ ...c, items: c.items.filter((i) => matches(i, q)) })).filter((c) => c.items.length > 0) : menu),
    [menu, q],
  );
  const all = useMemo(() => menu.flatMap((c) => c.items), [menu]);
  const { sections } = merchandising;
  const featured = sections.featured ? all.filter((i) => i.featured) : [];
  const deals = sections.deals ? all.filter((i) => i.badges.includes("deal")) : [];

  // Highlight the category being read: the last one whose heading passed under the tabs.
  useEffect(() => {
    const onScroll = () => {
      const line = (tabs.current?.getBoundingClientRect().bottom ?? 0) + 24;
      let current = shown[0]?.id ?? "";
      for (const c of shown) {
        const el = document.getElementById(`cat-${c.id}`);
        if (el && el.getBoundingClientRect().top <= line) current = c.id;
      }
      setActive(current);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [shown]);

  // Keep the highlighted tab in view on narrow screens, scrolling only the row of tabs
  // (scrollIntoView would also scroll the page).
  useEffect(() => {
    const tab = tabs.current?.querySelector<HTMLElement>(`[data-cat="${active}"]`);
    const row = tab?.parentElement;
    if (!tab || !row) return;
    const left = tab.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft || left + tab.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollTo({ left: left - 16, behavior: "smooth" });
    }
  }, [active]);

  const card = (item: PublicItem, layout: "grid" | "row") => (
    <ItemCard
      key={item.id}
      item={item}
      currency={currency}
      imageUrl={item.imageAssetId ? images[item.imageAssetId] : undefined}
      ordering={ordering}
      layout={layout}
    />
  );

  return (
    <div className="min-w-0">
      {ordering && sections.reorder && (
        <OrderAgain menu={menu} currency={currency} maxQuantity={ordering.maxQuantity} closedText={ordering.closedText} />
      )}

      {menu.length > 1 && <CategoryTiles menu={menu} images={images} />}

      {featured.length > 0 && (
        <Shelf id="best-sellers" title="Best sellers" icon={StarIcon}>
          {featured.map((i) => card(i, "row"))}
        </Shelf>
      )}
      {deals.length > 0 && (
        <Shelf id="deals" title="Deals" icon={TagIcon}>
          {deals.map((i) => card(i, "row"))}
        </Shelf>
      )}

      <div id="menu" className="scroll-mt-16 pt-8">
        <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Full menu</h2>
        <div ref={tabs} className="sticky top-16 z-20 -mx-4 border-b border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <label className="relative block sm:w-64 sm:shrink-0">
              <span className="sr-only">Search the menu</span>
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 opacity-60" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search the menu"
                className="block w-full rounded-full border border-line bg-surface py-2 pr-9 pl-9 text-sm text-ink placeholder:text-ink/50 focus-visible:border-accent focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/20 [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button type="button" onClick={() => setQuery("")} aria-label="Clear search" className="absolute top-1/2 right-2 grid size-6 -translate-y-1/2 place-items-center rounded-full hover:bg-subtle">
                  <XIcon className="size-3.5" />
                </button>
              )}
            </label>
            <nav aria-label="Menu categories" className="-mx-1 flex gap-2 overflow-x-auto px-1 [scrollbar-width:none]">
              {shown.map((c) => (
                <a
                  key={c.id}
                  href={`#${c.slug}`}
                  data-cat={c.id}
                  aria-current={active === c.id ? "true" : undefined}
                  className={cn(
                    "shrink-0 rounded-full px-4 py-1.5 text-sm font-semibold whitespace-nowrap transition",
                    active === c.id ? "bg-panel text-panel-fg" : "bg-subtle hover:bg-line",
                  )}
                >
                  {c.name}
                </a>
              ))}
            </nav>
          </div>
        </div>

        {shown.length === 0 ? (
          <div className="py-16 text-center" role="status">
            <p className="font-semibold">No dishes match “{query.trim()}”.</p>
            <button type="button" onClick={() => setQuery("")} className="mt-2 text-sm font-semibold underline underline-offset-4">Show the whole menu</button>
          </div>
        ) : (
          shown.map((c) => (
            <section key={c.id} id={c.slug} aria-labelledby={`cat-${c.id}`} className="scroll-mt-40 pt-8 sm:scroll-mt-32">
              <h3 id={`cat-${c.id}`} className="mb-4 flex items-baseline gap-2 text-xl font-bold tracking-tight sm:text-2xl">
                {c.name} <span className="text-sm font-medium opacity-60">{c.items.length}</span>
              </h3>
              <div className="grid gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-3">
                {c.items.map((item) => card(item, "grid"))}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}

/** A titled, sideways-scrolling row of cards (Best sellers, Deals). */
function Shelf({ id, title, icon: Icon, children }: { id: string; title: string; icon: typeof StarIcon; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-20 pt-8">
      <h2 id={`${id}-title`} className="mb-4 flex items-center gap-2.5 text-2xl font-extrabold tracking-tight sm:text-3xl">
        <span aria-hidden="true" className="grid size-9 place-items-center rounded-full bg-accent text-accent-fg"><Icon className="size-5" /></span>
        {title}
      </h2>
      <div className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-3 sm:scroll-px-6 lg:scroll-px-0 [scrollbar-width:thin] sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
        {children}
      </div>
    </section>
  );
}

/** "Explore the menu": a tile per category, with its photo or the brand colour and initial. */
function CategoryTiles({ menu, images }: { menu: PublicCategory[]; images: Record<string, string> }) {
  return (
    <nav aria-labelledby="explore-title" className="pt-8">
      <h2 id="explore-title" className="mb-4 text-2xl font-extrabold tracking-tight sm:text-3xl">Explore the menu</h2>
      <ul className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:thin] sm:-mx-6 sm:gap-4 sm:px-6 lg:mx-0 lg:px-0">
        {menu.map((c) => {
          const url = c.imageAssetId ? images[c.imageAssetId] : undefined;
          return (
            <li key={c.id} className="shrink-0">
              <a href={`#${c.slug}`} className="group flex w-24 flex-col items-center gap-2 text-center sm:w-28">
                <span className="grid aspect-square w-full place-items-center overflow-hidden rounded-[calc(var(--brand-radius)+8px)] bg-accent/15 ring-1 ring-line transition group-hover:ring-2 group-hover:ring-accent">
                  {url ? (
                    // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link
                    <img src={url} alt="" loading="lazy" className="size-full object-cover transition duration-300 group-hover:scale-105" />
                  ) : (
                    <span aria-hidden="true" className="text-3xl font-extrabold text-ink/70">{c.name.trim().charAt(0).toUpperCase()}</span>
                  )}
                </span>
                <span className="line-clamp-2 text-sm leading-tight font-semibold">{c.name}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * An item card. "grid": a row with the photo on the right on phones, a tall card with the
 * photo on top from small tablets up. "row": always tall and a fixed width, for shelves.
 * Without a photo the card is just its text (no empty placeholder).
 */
function ItemCard({ item, currency, imageUrl, ordering, layout }: {
  item: PublicItem; currency: string; imageUrl?: string; ordering?: MenuOrdering; layout: "grid" | "row";
}) {
  const orderable = ordering && item.available;
  const tall = layout === "row";
  const extras = [
    item.sizes.length > 1 && `${item.sizes.length} sizes`,
    item.optionGroups.length > 0 && (item.optionGroups.some((g) => g.minSelections > 0) ? "Choose options" : "Add-ons available"),
  ].filter(Boolean).join(" · ");

  return (
    <article
      aria-label={item.name}
      className={cn(
        "group relative flex overflow-hidden rounded-[calc(var(--brand-radius)+6px)] border border-line bg-surface transition",
        tall ? "w-60 shrink-0 snap-start flex-col sm:w-64" : "flex-row sm:flex-col",
        orderable && "hover:-translate-y-0.5 hover:border-line-strong hover:shadow-lg",
        !item.available && "opacity-60",
      )}
    >
      {imageUrl && (
        <div
          className={cn(
            "relative shrink-0 overflow-hidden bg-subtle",
            tall ? "aspect-[4/3] w-full" : "order-last m-3 size-28 rounded-(--brand-radius) sm:order-none sm:m-0 sm:aspect-[4/3] sm:size-auto sm:w-full sm:rounded-none",
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link */}
          <img src={imageUrl} alt="" loading="lazy" className="size-full object-cover transition duration-300 group-hover:scale-105" />
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col p-4">
        {item.badges.length > 0 && <ItemBadges badges={item.badges} className="mb-2" />}
        <h4 className="text-base leading-snug font-bold">{item.name}</h4>
        {item.description && <p className="mt-1 line-clamp-2 text-sm leading-relaxed opacity-75">{item.description}</p>}
        {extras && <p className="mt-1.5 text-xs font-medium opacity-60">{extras}</p>}
        <div className="mt-auto flex items-center justify-between gap-2 pt-3">
          <p className="text-lg font-extrabold tabular-nums">{priceText(item, currency)}</p>
          {!item.available && <span className="rounded-full bg-subtle px-2.5 py-1 text-xs font-semibold">Sold out</span>}
          {orderable && (
            <AddToCart item={item} currency={currency} imageUrl={imageUrl} maxQuantity={ordering.maxQuantity} closedText={ordering.closedText} />
          )}
        </div>
      </div>
    </article>
  );
}

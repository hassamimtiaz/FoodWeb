"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { PublicCategory, PublicItem } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { SearchIcon, XIcon, cn } from "@/components/ui";
import { AddToCart } from "./add-to-cart";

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
 * The menu: a search box, category tabs that follow the scroll, and item cards. Images come
 * as ready-made links (the storefront's /media route, or signed links in the staff preview).
 */
export function MenuBrowser({ menu, currency, images, ordering }: {
  menu: PublicCategory[];
  currency: string;
  images: Record<string, string>;
  /** Set on the live storefront; left out in the staff preview (no ordering). */
  ordering?: MenuOrdering;
}) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(menu[0]?.id ?? "");
  const tabs = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();

  const shown = useMemo(
    () => (q ? menu.map((c) => ({ ...c, items: c.items.filter((i) => matches(i, q)) })).filter((c) => c.items.length > 0) : menu),
    [menu, q],
  );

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

  return (
    <div id="menu" className="scroll-mt-16">
      <div ref={tabs} className="sticky top-16 z-20 -mx-4 border-b border-line bg-canvas/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:mx-0 lg:rounded-b-(--brand-radius) lg:px-0">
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
            <h2 id={`cat-${c.id}`} className="mb-4 flex items-baseline gap-2 text-2xl font-bold tracking-tight">
              {c.name} <span className="text-sm font-medium opacity-60">{c.items.length}</span>
            </h2>
            <div className="grid gap-3 md:grid-cols-2">
              {c.items.map((item) => (
                <ItemCard key={item.id} item={item} currency={currency} imageUrl={item.imageAssetId ? images[item.imageAssetId] : undefined} ordering={ordering} />
              ))}
            </div>
          </section>
        ))
      )}
    </div>
  );
}

function ItemCard({ item, currency, imageUrl, ordering }: { item: PublicItem; currency: string; imageUrl?: string; ordering?: MenuOrdering }) {
  const orderable = ordering && item.available;
  const extras = [
    item.sizes.length > 1 && `${item.sizes.length} sizes`,
    item.optionGroups.length > 0 && (item.optionGroups.some((g) => g.minSelections > 0) ? "Choose options" : "Add-ons available"),
  ].filter(Boolean).join(" · ");
  return (
    <article
      aria-label={item.name}
      className={cn(
        "group relative flex gap-4 rounded-[calc(var(--brand-radius)+4px)] border border-line bg-surface p-4 transition",
        orderable && "hover:-translate-y-0.5 hover:border-line-strong hover:shadow-md",
        !item.available && "opacity-60",
      )}
    >
      <div className={cn("flex min-w-0 flex-1 flex-col", orderable && !imageUrl && "pr-12")}>
        <h3 className="text-base font-bold leading-snug">{item.name}</h3>
        {item.description && <p className="mt-1 line-clamp-2 text-sm leading-relaxed opacity-75">{item.description}</p>}
        {extras && <p className="mt-1.5 text-xs font-medium opacity-60">{extras}</p>}
        <div className="mt-auto flex items-center gap-2 pt-3">
          <p className="font-bold tabular-nums">{priceText(item, currency)}</p>
          {!item.available && <span className="rounded-full bg-subtle px-2 py-0.5 text-xs font-semibold">Sold out</span>}
        </div>
      </div>
      {imageUrl && (
        // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link
        <img src={imageUrl} alt="" loading="lazy" className="size-28 shrink-0 rounded-(--brand-radius) bg-subtle object-cover sm:size-32" />
      )}
      {orderable && (
        <AddToCart
          item={item}
          currency={currency}
          imageUrl={imageUrl}
          maxQuantity={ordering.maxQuantity}
          closedText={ordering.closedText}
          className={imageUrl ? "right-2.5 bottom-2.5" : "right-4 bottom-4"}
        />
      )}
    </article>
  );
}

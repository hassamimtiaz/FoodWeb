"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { PublicBanner, PublicItem } from "@repo/core";
import { BANNER_INTERVAL_MS, carouselStep } from "@repo/core/storefront-rules";
import { ArrowLeftIcon, ArrowRightIcon, PauseIcon, PlayIcon, cn } from "@/components/ui";
import { ItemSheet, useHydrated } from "./add-to-cart";
import { brandButton } from "./brand-button";

/** A banner ready to show: its photo link, and for item buttons the item and its category. */
export type BannerSlide = PublicBanner & { url: string; item?: PublicItem; itemCategorySlug?: string };

const REDUCED = "(prefers-reduced-motion: reduce)";
function subscribeReduced(change: () => void) {
  const media = window.matchMedia(REDUCED);
  media.addEventListener("change", change);
  return () => media.removeEventListener("change", change);
}
/** True when the visitor's device asks for less motion: the carousel then never moves on its own. */
const useReducedMotion = () => useSyncExternalStore(subscribeReduced, () => window.matchMedia(REDUCED).matches, () => true);

/**
 * Promo banners at the top of the storefront (ADR-025, slice 2). Rotates every few seconds;
 * stops while the pointer is over it, while it has keyboard focus, when paused, or when the
 * device asks for reduced motion. Arrows, dots and swiping move between banners.
 */
export function BannerCarousel({ slides, brandName, currency, images, ordering }: {
  slides: BannerSlide[];
  brandName: string;
  currency: string;
  images: Record<string, string>;
  /** Set on the live storefront, so item buttons open the item; otherwise they go to its category. */
  ordering?: { maxQuantity: number; closedText: string | null };
}) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [sheetItem, setSheetItem] = useState<PublicItem | null>(null);
  const reduced = useReducedMotion();
  const touchX = useRef<number | null>(null);
  const count = slides.length;
  const current = Math.min(index, count - 1);
  const rotating = count > 1 && !paused && !hovered && !focused && !reduced && !sheetItem;

  useEffect(() => {
    if (!rotating) return;
    const timer = window.setInterval(() => setIndex((i) => carouselStep(i, count, 1)), BANNER_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [rotating, count]);

  const go = (delta: number) => setIndex((i) => carouselStep(i, count, delta));

  return (
    <section
      aria-roledescription="carousel"
      aria-label="Offers"
      className="relative"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <div
        aria-live={rotating ? "off" : "polite"}
        className="relative overflow-hidden rounded-[calc(var(--brand-radius)+8px)] bg-canvas/10 shadow-lg"
        onTouchStart={(e) => {
          touchX.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          const start = touchX.current;
          const end = e.changedTouches[0]?.clientX;
          touchX.current = null;
          if (start === null || end === undefined || Math.abs(end - start) < 40) return;
          go(end < start ? 1 : -1);
        }}
      >
        {slides.map((slide, i) => (
          <Slide
            key={slide.id}
            slide={slide}
            position={`${i + 1} of ${count}`}
            shown={i === current}
            first={i === 0}
            brandName={brandName}
            onOpenItem={ordering && slide.item ? () => setSheetItem(slide.item ?? null) : undefined}
          />
        ))}
      </div>

      {count > 1 && (
        <div className="mt-3 flex items-center justify-center gap-2">
          <ControlButton label="Previous banner" onClick={() => go(-1)}><ArrowLeftIcon className="size-4" /></ControlButton>
          <div className="flex items-center gap-1">
            {slides.map((slide, i) => (
              <button
                key={slide.id}
                type="button"
                aria-label={`Show banner ${i + 1}`}
                aria-current={i === current ? "true" : undefined}
                onClick={() => setIndex(i)}
                className="grid size-6 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/30"
              >
                <span aria-hidden="true" className={cn("block h-2 rounded-full transition-all", i === current ? "w-6 bg-accent" : "w-2 bg-panel-fg/40")} />
              </button>
            ))}
          </div>
          <ControlButton label="Next banner" onClick={() => go(1)}><ArrowRightIcon className="size-4" /></ControlButton>
          {!reduced && (
            <ControlButton label={paused ? "Play banners" : "Pause banners"} onClick={() => setPaused((p) => !p)}>
              {paused ? <PlayIcon className="size-4" /> : <PauseIcon className="size-4" />}
            </ControlButton>
          )}
        </div>
      )}

      {sheetItem && ordering && (
        <ItemSheet
          item={sheetItem}
          currency={currency}
          imageUrl={sheetItem.imageAssetId ? images[sheetItem.imageAssetId] : undefined}
          maxQuantity={ordering.maxQuantity}
          closedText={ordering.closedText}
          onClose={() => setSheetItem(null)}
        />
      )}
    </section>
  );
}

function ControlButton({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="grid size-9 place-items-center rounded-full border border-panel-fg/25 transition hover:bg-panel-fg/10 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/30"
    >
      {children}
    </button>
  );
}

function Slide({ slide, position, shown, first, brandName, onOpenItem }: {
  slide: BannerSlide; position: string; shown: boolean; first: boolean; brandName: string; onOpenItem?: () => void;
}) {
  const ready = useHydrated();
  const { action } = slide;
  const hasText = !!(slide.headline || slide.body || action);
  const button = action
    ? action.type === "item" && onOpenItem
      ? <button type="button" onClick={onOpenItem} disabled={!ready} className={brandButton("primary", "px-6 py-3 text-base")}>{action.text} <ArrowRightIcon className="size-4" /></button>
      : (
        <a href={`#${action.type === "category" ? action.slug : slide.itemCategorySlug ?? "menu"}`} className={brandButton("primary", "px-6 py-3 text-base")}>
          {action.text} <ArrowRightIcon className="size-4" />
        </a>
      )
    : null;

  return (
    <div
      role="group"
      aria-roledescription="slide"
      aria-label={slide.headline ? `${position}: ${slide.headline}` : position}
      aria-hidden={!shown}
      inert={!shown}
      className={cn("transition-opacity duration-500 motion-reduce:transition-none", shown ? "relative opacity-100" : "absolute inset-0 opacity-0")}
    >
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link */}
        <img
          src={slide.url}
          alt={slide.headline ? "" : `${brandName} offer`}
          loading={first ? "eager" : "lazy"}
          className="aspect-[2/1] w-full object-cover lg:aspect-[12/5]"
        />
        {hasText && (
          <div aria-hidden="true" className="absolute inset-0 hidden bg-linear-to-r from-panel/85 via-panel/40 to-transparent sm:block" />
        )}
      </div>
      {hasText && (
        <div className="bg-panel p-4 sm:absolute sm:inset-y-0 sm:left-0 sm:flex sm:max-w-xl sm:flex-col sm:justify-center sm:bg-transparent sm:p-10">
          {slide.headline && <p className="text-2xl font-extrabold tracking-tight text-balance sm:text-5xl">{slide.headline}</p>}
          {slide.body && <p className="mt-1 text-base text-balance opacity-90 sm:mt-3 sm:text-xl">{slide.body}</p>}
          {button && <div className="mt-4 sm:mt-6">{button}</div>}
        </div>
      )}
    </div>
  );
}

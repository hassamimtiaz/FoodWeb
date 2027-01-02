"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import type { PublicItem } from "@repo/core";
import { describeSelectionRule, quickAddable } from "@repo/core/menu-rules";
import { formatMoney } from "@repo/core/money";
import { MinusIcon, PlusIcon, XIcon, cn } from "@/components/ui";
import { ItemBadges } from "./badges";
import { addToCart, lineKey, removeLine, setQuantity, useCart } from "./cart";
import { brandButton } from "./brand-button";

const noSubscribe = () => () => {};
/** False until the page's scripts run: a click before that would do nothing. */
export const useHydrated = () => useSyncExternalStore(noSubscribe, () => true, () => false);

/**
 * The Add control on an item card, plus a hidden button over the whole card (the card must be
 * `relative`), so tapping anywhere on the card opens the item; keyboard and screen-reader
 * users get the Add button alone. Items with nothing to choose go straight into the cart
 * (quickAddable) and the button becomes a − 1 + stepper; others open the item sheet.
 */
export function AddToCart({ item, currency, imageUrl, maxQuantity, closedText, className }: {
  item: PublicItem;
  currency: string;
  imageUrl?: string;
  maxQuantity: number;
  /** Why ordering is off right now, or null when it's on. The item can still be opened. */
  closedText: string | null;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ready = useHydrated();
  const cart = useCart();
  const quick = quickAddable(item) && !closedText;
  const key = lineKey(item.id, null, []);
  const inCart = quick ? (cart.lines.find((l) => l.key === key)?.quantity ?? 0) : 0;
  const addPlain = () =>
    addToCart({ itemId: item.id, variantId: null, optionIds: [], quantity: 1, name: item.name, detail: "", unitPriceMinor: item.priceMinor }, maxQuantity);

  return (
    <>
      <button type="button" tabIndex={-1} aria-hidden="true" disabled={!ready} onClick={() => setOpen(true)} className="absolute inset-0 cursor-pointer rounded-[inherit]" />
      {inCart > 0 ? (
        <div role="group" aria-label={`${item.name} in your cart`} className={cn("relative z-10 flex items-center gap-1 rounded-full bg-accent p-1 text-accent-fg shadow-sm", className)}>
          <button type="button" aria-label={inCart > 1 ? `One less ${item.name}` : `Remove ${item.name}`} onClick={() => (inCart > 1 ? setQuantity(key, inCart - 1) : removeLine(key))}
            className="grid size-8 place-items-center rounded-full hover:bg-accent-fg/15">
            <MinusIcon className="size-4" />
          </button>
          <span className="w-6 text-center text-sm font-bold tabular-nums" aria-live="polite">{inCart}</span>
          <button type="button" aria-label={`One more ${item.name}`} disabled={inCart >= maxQuantity} onClick={() => setQuantity(key, inCart + 1)}
            className="grid size-8 place-items-center rounded-full hover:bg-accent-fg/15 disabled:opacity-40">
            <PlusIcon className="size-4" />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => (quick ? addPlain() : setOpen(true))}
          aria-label={`Add ${item.name}`}
          disabled={!ready}
          className={cn(
            "relative z-10 inline-flex h-10 items-center gap-1.5 rounded-full bg-accent pr-4 pl-3 text-sm font-bold text-accent-fg shadow-sm transition",
            "hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/30 disabled:opacity-60",
            className,
          )}
        >
          <PlusIcon className="size-4" /> Add
        </button>
      )}
      {open && (
        <ItemSheet item={item} currency={currency} imageUrl={imageUrl} maxQuantity={maxQuantity} closedText={closedText} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

/**
 * The item's sheet: photo, description, size, options and quantity. A bottom sheet on phones
 * and a centred card on bigger screens, on the native <dialog> (focus stays inside, Esc closes).
 */
export function ItemSheet({ item, currency, imageUrl, maxQuantity, closedText, onClose }: {
  item: PublicItem; currency: string; imageUrl?: string; maxQuantity: number; closedText: string | null; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [sizeId, setSizeId] = useState<string | null>(item.sizes[0]?.id ?? null);
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [quantity, setQuantity] = useState(1);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const size = item.sizes.find((s) => s.id === sizeId) ?? null;
  const optionIds = item.optionGroups.flatMap((g) => chosen[g.id] ?? []);
  const options = item.optionGroups.flatMap((g) => g.options.filter((o) => (chosen[g.id] ?? []).includes(o.id)));
  const unit = (size ? size.priceMinor : item.priceMinor) + options.reduce((n, o) => n + o.priceDeltaMinor, 0);
  const missing = item.optionGroups.filter((g) => (chosen[g.id] ?? []).length < g.minSelections);
  const canAdd = item.available && !closedText;

  const toggle = (groupId: string, optionId: string, single: boolean) =>
    setChosen((c) => {
      const now = c[groupId] ?? [];
      if (single) return { ...c, [groupId]: [optionId] };
      return { ...c, [groupId]: now.includes(optionId) ? now.filter((id) => id !== optionId) : [...now, optionId] };
    });

  const submit = () => {
    setTried(true);
    if (!canAdd || missing.length > 0) return;
    addToCart({
      itemId: item.id, variantId: size?.id ?? null, optionIds, quantity, name: item.name,
      detail: [size?.name, ...options.map((o) => o.name)].filter(Boolean).join(" · "), unitPriceMinor: unit,
    }, maxQuantity);
    onClose();
  };

  const choiceRow = "flex cursor-pointer items-center justify-between gap-3 rounded-(--brand-radius) border border-line px-3.5 py-3 text-sm transition hover:border-line-strong has-checked:border-accent has-checked:bg-accent/10";

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className={cn(
        "mx-auto mt-auto mb-0 max-h-[92dvh] w-full max-w-lg overflow-hidden bg-surface p-0 text-ink shadow-pop",
        "rounded-t-[calc(var(--brand-radius)+8px)] sm:m-auto sm:rounded-[calc(var(--brand-radius)+8px)]",
        "backdrop:bg-backdrop",
      )}
    >
      <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="flex max-h-[92dvh] flex-col" aria-label={`Choose options for ${item.name}`}>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="relative">
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link
              <img src={imageUrl} alt="" className="aspect-[4/3] w-full bg-subtle object-cover sm:aspect-video" />
            ) : (
              <div aria-hidden="true" className="h-14" />
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="absolute top-3 right-3 grid size-9 place-items-center rounded-full bg-surface text-ink shadow-md hover:bg-subtle"
            >
              <XIcon />
            </button>
          </div>

          <div className="space-y-6 px-5 pt-4 pb-6">
            <div>
              {item.badges.length > 0 && <ItemBadges badges={item.badges} className="mb-2" />}
              <h2 id={titleId} className="pr-10 text-2xl font-bold tracking-tight">{item.name}</h2>
              <p className="mt-1 text-lg font-semibold tabular-nums">{formatMoney(size ? size.priceMinor : item.priceMinor, currency)}</p>
              {item.description && <p className="mt-2 text-sm leading-relaxed opacity-80">{item.description}</p>}
            </div>

            {item.sizes.length > 0 && (
              <fieldset>
                <legend className="mb-2 flex w-full items-center justify-between gap-2 text-base font-bold">
                  Size <span className="rounded-full bg-subtle px-2 py-0.5 text-xs font-semibold">Required</span>
                </legend>
                <div className="space-y-2">
                  {item.sizes.map((s) => (
                    <label key={s.id} className={choiceRow}>
                      <span className="flex items-center gap-3">
                        <input type="radio" name="size" value={s.id} checked={sizeId === s.id} onChange={() => setSizeId(s.id)} className="size-4 accent-accent" />
                        {s.name}
                      </span>
                      <span className="tabular-nums">{formatMoney(s.priceMinor, currency)}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {item.optionGroups.map((g) => {
              const single = g.maxSelections === 1;
              const picked = chosen[g.id] ?? [];
              const error = tried && picked.length < g.minSelections;
              return (
                <fieldset key={g.id} aria-describedby={error ? `${g.id}-error` : undefined}>
                  <legend className="mb-2 flex w-full items-center justify-between gap-2 text-base font-bold">
                    {g.name}
                    <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", error ? "bg-accent text-accent-fg" : "bg-subtle")}>
                      {describeSelectionRule(g.minSelections, g.maxSelections)}
                    </span>
                  </legend>
                  <div className="space-y-2">
                    {g.options.map((o) => {
                      const on = picked.includes(o.id);
                      const full = !single && !on && picked.length >= g.maxSelections;
                      return (
                        <label key={o.id} className={cn(choiceRow, full && "cursor-not-allowed opacity-50")}>
                          <span className="flex items-center gap-3">
                            <input
                              type={single ? "radio" : "checkbox"}
                              name={`group-${g.id}`}
                              checked={on}
                              disabled={full}
                              onChange={() => toggle(g.id, o.id, single)}
                              className="size-4 accent-accent"
                            />
                            {o.name}
                          </span>
                          {o.priceDeltaMinor > 0 && <span className="tabular-nums opacity-80">+{formatMoney(o.priceDeltaMinor, currency)}</span>}
                        </label>
                      );
                    })}
                  </div>
                  {error && (
                    <p id={`${g.id}-error`} role="alert" className="mt-2 text-sm font-semibold">
                      {g.minSelections === 1 ? `Choose ${g.name}.` : `Choose at least ${g.minSelections}.`}
                    </p>
                  )}
                </fieldset>
              );
            })}
          </div>
        </div>

        <div className="border-t border-line bg-surface px-5 py-4">
          {!item.available ? (
            <p className="text-center text-sm font-semibold">Sold out for now.</p>
          ) : closedText ? (
            <p className="text-center text-sm font-semibold" role="status">{closedText}</p>
          ) : (
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1 rounded-full border border-line p-1" role="group" aria-label="Quantity">
                <button type="button" className="grid size-9 place-items-center rounded-full hover:bg-subtle disabled:opacity-40" onClick={() => setQuantity((q) => Math.max(1, q - 1))} disabled={quantity <= 1} aria-label="Fewer">
                  <MinusIcon />
                </button>
                <span className="w-7 text-center font-bold tabular-nums" aria-live="polite">{quantity}</span>
                <button type="button" className="grid size-9 place-items-center rounded-full hover:bg-subtle disabled:opacity-40" onClick={() => setQuantity((q) => Math.min(maxQuantity, q + 1))} disabled={quantity >= maxQuantity} aria-label="More">
                  <PlusIcon />
                </button>
              </div>
              <button type="submit" className={brandButton("primary", "flex-1 py-3 text-base")}>
                Add to cart · {formatMoney(unit * quantity, currency)}
              </button>
            </div>
          )}
        </div>
      </form>
    </dialog>
  );
}

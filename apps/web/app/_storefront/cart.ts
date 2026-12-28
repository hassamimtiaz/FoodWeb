"use client";

import { useMemo, useSyncExternalStore } from "react";

/*
 * The storefront cart, kept in this browser only (spec 13.3: local cart, no durable personal
 * data). Browser storage is per address, so each storefront host has its own cart. Prices
 * here are for display only: checkout always asks the server for the real quote.
 */

export type CartLine = {
  /** Same item, size and options share one line. */
  key: string;
  itemId: string;
  variantId: string | null;
  optionIds: string[];
  quantity: number;
  name: string;
  /** Size and options in words, e.g. "Large · Ketchup". */
  detail: string;
  unitPriceMinor: number;
};
export type Cart = { lines: CartLine[] };
export type LastOrder = { token: string; orderNumber: number; placedAt: string };

const CART = "cart:v1";
const LAST_ORDER = "last-order:v1";
const CHANGED = "storefront-storage";
const EMPTY = JSON.stringify({ lines: [] });

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // storage blocked (private mode): the cart just isn't kept
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // ignore: see read()
  }
  window.dispatchEvent(new Event(CHANGED));
}
function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGED, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGED, onChange);
  };
}

function parseCart(raw: string | null): Cart {
  try {
    const v = JSON.parse(raw ?? EMPTY);
    return Array.isArray(v?.lines) ? { lines: v.lines.filter((l: CartLine) => typeof l?.itemId === "string" && Number.isInteger(l.quantity)) } : { lines: [] };
  } catch {
    return { lines: [] };
  }
}

const lineKey = (itemId: string, variantId: string | null, optionIds: string[]) => [itemId, variantId ?? "", ...[...optionIds].sort()].join("|");

/** The cart, kept in step across tabs. Empty on the server and before hydration. */
export function useCart(): Cart {
  const raw = useSyncExternalStore(subscribe, () => read(CART) ?? EMPTY, () => EMPTY);
  return useMemo(() => parseCart(raw), [raw]);
}

export function useLastOrder(): LastOrder | null {
  const raw = useSyncExternalStore(subscribe, () => read(LAST_ORDER), () => null);
  return useMemo(() => {
    try {
      const v = raw ? JSON.parse(raw) : null;
      return v && typeof v.token === "string" ? (v as LastOrder) : null;
    } catch {
      return null;
    }
  }, [raw]);
}

function update(change: (cart: Cart) => Cart) {
  write(CART, JSON.stringify(change(parseCart(read(CART)))));
}

export function addToCart(line: Omit<CartLine, "key">, maxQuantity: number) {
  const key = lineKey(line.itemId, line.variantId, line.optionIds);
  update((cart) => {
    const existing = cart.lines.find((l) => l.key === key);
    if (existing) {
      return { lines: cart.lines.map((l) => (l.key === key ? { ...l, ...line, key, quantity: Math.min(maxQuantity, l.quantity + line.quantity) } : l)) };
    }
    return { lines: [...cart.lines, { ...line, key }] };
  });
}

export function setQuantity(key: string, quantity: number) {
  update((cart) => ({ lines: cart.lines.map((l) => (l.key === key ? { ...l, quantity } : l)) }));
}

export function removeLine(key: string) {
  update((cart) => ({ lines: cart.lines.filter((l) => l.key !== key) }));
}

export function clearCart() {
  write(CART, null);
}

export function rememberOrder(order: LastOrder) {
  write(LAST_ORDER, JSON.stringify(order));
}

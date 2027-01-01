"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { OrderingState, PublicItem, Quote } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { BagIcon, CheckIcon, ScooterIcon, cn } from "@/components/ui";
import { brandButton } from "../../../_storefront/brand-button";
import {
  clearCart, rememberOrder, removeLine, setPreferences, setQuantity, useCart, usePreferences, type Fulfillment,
} from "../../../_storefront/cart";
import { Suggestions } from "../../../_storefront/suggestions";
import { placeOrderAction, quoteAction } from "../actions";

const corner: CSSProperties = { borderRadius: "var(--brand-radius)" };
const card = "rounded-[calc(var(--brand-radius)+4px)] border border-line bg-surface p-5 shadow-sm sm:p-6";

export type CheckoutBranch = { id: string; name: string; address: string | null; pickupEnabled: boolean; deliveryEnabled: boolean };
type Details = { name: string; phone: string; email: string; address: string; note: string };

const newKey = () => crypto.randomUUID().replaceAll("-", "");

/** Guest checkout: the cart priced by the server, pickup or delivery, contact details, Place order. */
export function CheckoutForm({ branches, currency, maxQuantity, suggestions }: {
  branches: CheckoutBranch[];
  currency: string;
  maxQuantity: number;
  /** "Complete your order" items (ADR-025), or null for none. */
  suggestions: { title: string; items: PublicItem[]; images: Record<string, string> } | null;
}) {
  const router = useRouter();
  const cart = useCart();
  // Start from what the customer chose on the storefront (or last time), until they change it here.
  const prefs = usePreferences();
  const [pickedBranch, setPickedBranch] = useState<string | null>(null);
  const branchId = pickedBranch ?? (branches.some((b) => b.id === prefs.branchId) ? prefs.branchId : null) ?? branches[0]?.id ?? "";
  const branch = branches.find((b) => b.id === branchId) ?? branches[0];
  const [pickedMethod, setPickedMethod] = useState<Fulfillment | null>(null);
  const chosenMethod = pickedMethod ?? prefs.method;
  const setBranchId = (id: string) => {
    setPickedBranch(id);
    setPreferences({ branchId: id });
  };
  const setMethod = (m: Fulfillment) => {
    setPickedMethod(m);
    setPreferences({ method: m });
  };
  const fulfillment: Fulfillment = chosenMethod && branch?.[chosenMethod === "pickup" ? "pickupEnabled" : "deliveryEnabled"]
    ? chosenMethod : branch?.pickupEnabled ? "pickup" : "delivery";
  const [details, setDetails] = useState<Details>({ name: "", phone: "", email: "", address: "", note: "" });

  const [quote, setQuote] = useState<Quote | null>(null);
  const [ordering, setOrdering] = useState<OrderingState | null>(null);
  const [quoteError, setQuoteError] = useState<{ message: string; lines: Record<number, string> } | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [placing, startPlacing] = useTransition();
  const [placed, setPlaced] = useState(false);
  // One key per exact request: a retry of the same request reuses it, so it can't order twice.
  const attempt = useRef<{ payload: string; key: string } | null>(null);

  const cartRequest = useMemo(() => ({
    branchId: branch?.id ?? "",
    fulfillment,
    lines: cart.lines.map(({ itemId, variantId, optionIds, quantity }) => ({ itemId, variantId, optionIds, quantity })),
  }), [branch?.id, fulfillment, cart.lines]);
  const cartKey = JSON.stringify(cartRequest);

  // Ask the server for the real price whenever the cart, branch or method changes.
  useEffect(() => {
    if (placed || cartRequest.lines.length === 0) return;
    let current = true;
    const timer = setTimeout(async () => {
      try {
        const r = await quoteAction(cartRequest);
        if (!current) return;
        if (r.quote) {
          setQuote(r.quote);
          setOrdering(r.ordering ?? null);
          setQuoteError(null);
        } else {
          const lines: Record<number, string> = {};
          for (const [k, v] of Object.entries(r.fields ?? {})) {
            const m = /^lines\.(\d+)/.exec(k);
            if (m) lines[Number(m[1])] = v;
          }
          setQuote(null);
          setQuoteError({ message: Object.keys(lines).length ? "Some items in your cart can't be ordered." : (r.fields?.fulfillment ?? r.error ?? "Something went wrong."), lines });
        }
      } catch {
        if (current) setQuoteError({ message: "We couldn't reach the restaurant to check prices. Check your connection.", lines: {} });
      }
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
    // cartKey stands for cartRequest's contents.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cartKey, placed]);

  const set = (k: keyof Details) => (e: { target: { value: string } }) => {
    setDetails((d) => ({ ...d, [k]: e.target.value }));
    const field = k === "name" || k === "phone" || k === "email" ? `customer.${k}` : k;
    setFields((f) => Object.fromEntries(Object.entries(f).filter(([name]) => name !== field)));
  };

  const submit = () => {
    if (!quote) return;
    const body = {
      ...cartRequest,
      customer: { name: details.name, phone: details.phone, email: details.email },
      address: fulfillment === "delivery" ? details.address : "",
      note: details.note,
    };
    const payload = JSON.stringify(body);
    if (attempt.current?.payload !== payload) attempt.current = { payload, key: newKey() };
    const { key } = attempt.current;
    setNotice(null);
    startPlacing(async () => {
      let r;
      try {
        r = await placeOrderAction({ ...body, idempotencyKey: key, quoteSignature: quote.signature });
      } catch {
        setNotice({ tone: "error", text: "We couldn't reach the restaurant, so we don't know if your order went through. Press Place order again: it won't be placed twice." });
        return;
      }
      if (r.placed) {
        setPlaced(true);
        rememberOrder({
          token: r.placed.trackingToken, orderNumber: r.placed.orderNumber, placedAt: new Date().toISOString(),
          lines: cart.lines.map(({ itemId, variantId, optionIds, quantity }) => ({ itemId, variantId, optionIds, quantity })),
        });
        clearCart();
        router.push(`/order#${r.placed.trackingToken}`);
        return;
      }
      if (r.code === "QUOTE_CHANGED" && r.quote) {
        setQuote(r.quote);
        setNotice({ tone: "info", text: `Prices changed since you opened your cart. The new total is ${formatMoney(r.quote.totalMinor, r.quote.currency)}. Check it and press Place order again.` });
        return;
      }
      if (r.code === "IDEMPOTENCY_CONFLICT") attempt.current = null;
      setFields({ ...(r.fields ?? {}) });
      setNotice({ tone: "error", text: r.error ?? "Something went wrong." });
    });
  };

  if (placed) return <p role="status" className="py-12 text-center font-semibold">Order placed. Opening your order…</p>;
  if (cart.lines.length === 0) {
    return (
      <div className={cn(card, "mx-auto max-w-md py-12 text-center")}>
        <span className="mx-auto grid size-16 place-items-center rounded-full bg-subtle"><BagIcon className="size-7" /></span>
        <p className="mt-4 text-lg font-bold">Your cart is empty.</p>
        <p className="mt-1 text-sm opacity-75">Pick something tasty from the menu first.</p>
        <Link href="/" className={brandButton("primary", "mt-4")} style={corner}>Back to the menu</Link>
      </div>
    );
  }

  const canPlace = !!quote && ordering?.open === true && quote.meetsMinimum && !placing;

  return (
    <form className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem]" onSubmit={(e) => { e.preventDefault(); submit(); }} noValidate>
      <div className="space-y-6">
        <section aria-labelledby="cart-heading" className={card}>
          <h2 id="cart-heading" className="mb-3 text-lg font-bold">Your cart</h2>
          <ul className="-mx-5 -mb-5 divide-y divide-line border-t border-line sm:-mx-6 sm:-mb-6">
            {cart.lines.map((l, i) => {
              const priced = quote?.lines[i];
              const error = quoteError?.lines[i] ?? fields[`lines.${i}`];
              return (
                <li key={l.key} className="flex flex-wrap items-start gap-3 px-5 py-4 sm:px-6" aria-label={l.name}>
                  <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
                    <p className="font-semibold">{l.name}</p>
                    {l.detail && <p className="text-sm opacity-80">{l.detail}</p>}
                    {error && <p role="alert" className="mt-1 text-sm font-semibold">{error}</p>}
                  </div>
                  <div className="flex items-center gap-2" role="group" aria-label={`Quantity of ${l.name}`}>
                    <button type="button" className={brandButton("secondary", "size-8 px-0 py-0")} style={corner} aria-label={`Fewer ${l.name}`}
                      onClick={() => (l.quantity > 1 ? setQuantity(l.key, l.quantity - 1) : removeLine(l.key))}>−</button>
                    <span className="w-6 text-center font-semibold tabular-nums">{l.quantity}</span>
                    <button type="button" className={brandButton("secondary", "size-8 px-0 py-0")} style={corner} aria-label={`More ${l.name}`}
                      disabled={l.quantity >= maxQuantity} onClick={() => setQuantity(l.key, l.quantity + 1)}>+</button>
                  </div>
                  <div className="ml-auto w-24 text-right">
                    <p className="font-semibold tabular-nums">{formatMoney(priced?.lineTotalMinor ?? l.unitPriceMinor * l.quantity, currency)}</p>
                    <button type="button" className="text-sm underline underline-offset-2" onClick={() => removeLine(l.key)} aria-label={`Remove ${l.name}`}>Remove</button>
                  </div>
                </li>
              );
            })}
          </ul>
          {suggestions && (
            <Suggestions
              {...suggestions}
              currency={currency}
              maxQuantity={maxQuantity}
              className="-mx-5 -mb-5 mt-5 border-t border-line px-5 py-4 sm:-mx-6 sm:-mb-6 sm:px-6"
            />
          )}
        </section>

        <section aria-labelledby="how-heading" className={cn(card, "space-y-4")}>
          <h2 id="how-heading" className="text-lg font-bold">How do you want it?</h2>
          {branches.length > 1 && (
            <BrandField label="Branch" error={fields.branchId}>
              {(id) => (
                <select id={id} value={branch?.id} onChange={(e) => setBranchId(e.target.value)} className={inputClass} style={corner}>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              )}
            </BrandField>
          )}
          <fieldset>
            <legend className="mb-2 text-sm font-semibold">Pickup or delivery</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {(["pickup", "delivery"] as const).filter((m) => branch?.[m === "pickup" ? "pickupEnabled" : "deliveryEnabled"]).map((m) => {
                const Icon = m === "pickup" ? BagIcon : ScooterIcon;
                const on = fulfillment === m;
                return (
                  <label key={m} className={cn("relative flex cursor-pointer items-center gap-3 border-2 p-4 transition has-focus-visible:ring-4 has-focus-visible:ring-accent/30", on ? "border-accent bg-accent/10" : "border-line hover:border-line-strong")} style={corner}>
                    {/* Invisible, but covering the whole tile, so a tap anywhere selects it. */}
                    <input type="radio" name="fulfillment" value={m} checked={on} onChange={() => setMethod(m)} className="absolute inset-0 size-full cursor-pointer opacity-0" />
                    <span className={cn("grid size-11 shrink-0 place-items-center rounded-full", on ? "bg-accent text-accent-fg" : "bg-subtle")}><Icon className="size-5" /></span>
                    <span>
                      <span className="block font-bold">{m === "pickup" ? "Pickup" : "Delivery"}</span>
                      <span className="block text-sm opacity-75">{m === "pickup" ? "Collect it from the restaurant" : "Brought to your door"}</span>
                    </span>
                    {on && <CheckIcon aria-hidden="true" className="absolute top-3 right-3 size-5" />}
                  </label>
                );
              })}
            </div>
            {fulfillment === "pickup" && branch?.address && <p className="mt-2 text-sm">Pick up from {branch.name}: {branch.address}</p>}
          </fieldset>
        </section>

        <section aria-labelledby="details-heading" className={cn(card, "space-y-4")}>
          <h2 id="details-heading" className="text-lg font-bold">Your details</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <BrandField label="Name" error={fields["customer.name"]}>
              {(id, describedBy) => <input id={id} aria-describedby={describedBy} aria-invalid={!!fields["customer.name"] || undefined} value={details.name} onChange={set("name")} autoComplete="name" maxLength={80} className={inputClass} style={corner} />}
            </BrandField>
            <BrandField label="Phone" error={fields["customer.phone"]}>
              {(id, describedBy) => <input id={id} aria-describedby={describedBy} aria-invalid={!!fields["customer.phone"] || undefined} value={details.phone} onChange={set("phone")} type="tel" autoComplete="tel" maxLength={30} className={inputClass} style={corner} />}
            </BrandField>
            <BrandField label="Email (optional)" error={fields["customer.email"]}>
              {(id, describedBy) => <input id={id} aria-describedby={describedBy} aria-invalid={!!fields["customer.email"] || undefined} value={details.email} onChange={set("email")} type="email" autoComplete="email" maxLength={254} className={inputClass} style={corner} />}
            </BrandField>
          </div>
          {fulfillment === "delivery" && (
            <BrandField label="Delivery address" error={fields.address}>
              {(id, describedBy) => <textarea id={id} aria-describedby={describedBy} aria-invalid={!!fields.address || undefined} value={details.address} onChange={set("address")} autoComplete="street-address" maxLength={300} rows={3} className={inputClass} style={corner} />}
            </BrandField>
          )}
          <BrandField label="Note for the restaurant (optional)" error={fields.note}>
            {(id, describedBy) => <textarea id={id} aria-describedby={describedBy} value={details.note} onChange={set("note")} maxLength={300} rows={2} className={inputClass} style={corner} />}
          </BrandField>
        </section>
      </div>

      <aside aria-label="Order total" className="lg:sticky lg:top-24 lg:self-start">
        <div className={cn(card, "space-y-3")}>
          <h2 className="text-lg font-bold">Total</h2>
          {quote ? (
            <dl className="space-y-1.5 text-sm">
              <Row label="Subtotal" value={formatMoney(quote.subtotalMinor, quote.currency)} />
              {quote.fulfillment === "delivery" && (
                <Row label="Delivery" value={quote.deliveryMinor > 0 ? formatMoney(quote.deliveryMinor, quote.currency) : "Free"} />
              )}
              <div className="border-t border-line pt-2"><Row label="Total" value={formatMoney(quote.totalMinor, quote.currency)} strong /></div>
            </dl>
          ) : (
            <p className="text-sm" role="status">{quoteError?.message ?? "Checking prices…"}</p>
          )}
          {quote && !quote.meetsMinimum && (
            <p className="text-sm font-semibold">The minimum order is {formatMoney(quote.minOrderMinor, quote.currency)}. Add a little more.</p>
          )}
          {ordering && !ordering.open && <p className="text-sm font-semibold" role="status">{ordering.message}</p>}
          <p className="text-sm">Pay cash {fulfillment === "pickup" ? "when you pick up" : "on delivery"}.</p>
          {notice && <p role="alert" className={cn("border p-3 text-sm", notice.tone === "error" ? "border-ink font-semibold" : "border-accent")} style={corner}>{notice.text}</p>}
          <button type="submit" className={brandButton("primary", "w-full justify-between py-3.5 text-base")} disabled={!canPlace} aria-disabled={!canPlace}>
            <span>{placing ? "Placing your order…" : "Place order"}</span>
            {quote && !placing && <span className="tabular-nums">{formatMoney(quote.totalMinor, quote.currency)}</span>}
          </button>
        </div>
      </aside>
    </form>
  );
}

const inputClass = "block w-full border border-line-strong bg-canvas px-3.5 py-2.5 text-sm text-ink transition focus-visible:border-accent focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/20";

function BrandField({ label, error, children }: { label: string; error?: string; children: (id: string, describedBy?: string) => ReactNode }) {
  const id = `f-${label.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-sm font-semibold">{label}</label>
      {children(id, error ? `${id}-error` : undefined)}
      {error && <p id={`${id}-error`} className="mt-1 text-sm font-semibold">{error}</p>}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3", strong && "text-base font-bold")}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

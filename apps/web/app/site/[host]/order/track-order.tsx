"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import Link from "next/link";
import { formatMoney } from "@repo/core/money";
import { CheckIcon, PhoneIcon, cn } from "@/components/ui";
import { brandButton } from "../../../_storefront/brand-button";
import { useLastOrder } from "../../../_storefront/cart";
import { trackOrderAction, type TrackedOrderView } from "../actions";

const corner: CSSProperties = { borderRadius: "var(--brand-radius)" };
const REFRESH_MS = 20_000;

const STATUS: Record<TrackedOrderView["status"], string> = {
  placed: "Order placed",
  accepted: "Accepted",
  preparing: "Being prepared",
  ready: "Ready",
  out_for_delivery: "On the way",
  completed: "Completed",
  rejected: "Rejected by the restaurant",
  cancelled: "Cancelled",
};
const DONE = new Set(["completed", "rejected", "cancelled"]);
const card = "rounded-[calc(var(--brand-radius)+4px)] border border-line bg-surface p-5 shadow-sm sm:p-6";

const STEPS: Record<"pickup" | "delivery", TrackedOrderView["status"][]> = {
  pickup: ["placed", "accepted", "preparing", "ready", "completed"],
  delivery: ["placed", "accepted", "preparing", "ready", "out_for_delivery", "completed"],
};
const STEP_LABEL: Partial<Record<TrackedOrderView["status"], string>> = {
  placed: "Placed", accepted: "Accepted", preparing: "Preparing", ready: "Ready", out_for_delivery: "On the way", completed: "Done",
};

/** A picture of how far the order has got; the timeline below says the same in words. */
function Progress({ order }: { order: TrackedOrderView }) {
  const steps = STEPS[order.fulfillment === "pickup" ? "pickup" : "delivery"];
  const at = steps.indexOf(order.status);
  if (at < 0) return null;
  return (
    <ol aria-hidden="true" className="mt-6 flex items-start">
      {steps.map((s, i) => (
        <li key={s} className="relative flex flex-1 flex-col items-center text-center">
          {i > 0 && <span className={cn("absolute top-4 right-1/2 h-1 w-full -translate-y-1/2", i <= at ? "bg-accent" : "bg-line")} />}
          <span className={cn(
            "relative z-10 grid size-8 place-items-center rounded-full border-2 text-xs font-bold",
            i < at && "border-accent bg-accent text-accent-fg",
            i === at && "border-accent bg-surface text-ink ring-4 ring-accent/25",
            i > at && "border-line bg-surface text-ink/50",
          )}>
            {i < at || (i === at && order.status === "completed") ? <CheckIcon className="size-4" /> : i + 1}
          </span>
          <span className={cn("mt-2 hidden text-xs font-semibold sm:block", i > at && "opacity-50")}>{STEP_LABEL[s]}</span>
        </li>
      ))}
    </ol>
  );
}

// The code sits after "#", which browsers never send to the server or to other sites.
const subscribeHash = (on: () => void) => {
  window.addEventListener("hashchange", on);
  return () => window.removeEventListener("hashchange", on);
};

/** The customer's order: status timeline, items and total, refreshed every 20 seconds. */
export function TrackOrder({ timeZone, phone }: { timeZone: string; phone: string | null }) {
  const hash = useSyncExternalStore(subscribeHash, () => window.location.hash.slice(1), () => "");
  const last = useLastOrder();
  const token = hash || last?.token || "";
  const [result, setResult] = useState<{ token: string; order?: TrackedOrderView; error?: string } | null>(null);

  useEffect(() => {
    if (!token) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const r = await trackOrderAction(token);
        if (!current) return;
        setResult({ token, ...r });
        if (r.order && !DONE.has(r.order.status)) timer = setTimeout(load, REFRESH_MS);
      } catch {
        if (!current) return;
        setResult((prev) => ({ token, order: prev?.token === token ? prev.order : undefined, error: "We couldn't reach the restaurant. Trying again…" }));
        timer = setTimeout(load, REFRESH_MS);
      }
    };
    void load();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [token]);

  const time = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone }).format(new Date(iso));
  const shown = result?.token === token ? result : null;

  if (!token) {
    return (
      <div className={cn(card, "mx-auto max-w-md py-12 text-center")}>
        <p className="font-semibold">There&apos;s no order to show on this device.</p>
        <Link href="/" className={brandButton("primary", "mt-4")} style={corner}>Back to the menu</Link>
      </div>
    );
  }
  if (!shown) return <p role="status" className="py-12 text-center">Loading your order…</p>;
  if (!shown.order) {
    return (
      <div className={cn(card, "mx-auto max-w-md py-12 text-center")}>
        <p className="font-semibold" role="alert">{shown.error}</p>
        <Link href="/" className={brandButton("primary", "mt-4")} style={corner}>Back to the menu</Link>
      </div>
    );
  }

  const o = shown.order;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section aria-labelledby="status-heading" className={card}>
        <p className="text-sm font-semibold opacity-80">Order #{o.orderNumber} · {o.fulfillment === "pickup" ? "Pickup" : "Delivery"} · {o.branchName}</p>
        <h1 id="status-heading" className="mt-1 text-3xl font-extrabold tracking-tight sm:text-4xl" aria-live="polite">{STATUS[o.status]}</h1>
        {o.status === "placed" && <p className="mt-2">The restaurant has your order and will confirm it soon.</p>}
        <Progress order={o} />
        {shown.error && <p className="mt-2 text-sm" role="status">{shown.error}</p>}
        <ol aria-label="Order progress" className="mt-6 space-y-3 border-l-2 border-accent pl-4">
          {o.timeline.map((t, i) => (
            <li key={i} className="text-sm">
              <span className="font-semibold">{STATUS[t.status]}</span> <span className="opacity-80">{time(t.at)}</span>
            </li>
          ))}
        </ol>
        {!DONE.has(o.status) && <p className="mt-6 text-xs opacity-80">This page updates by itself.</p>}
        {phone && (
          <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className={brandButton("secondary", "mt-5")}>
            <PhoneIcon /> Call the restaurant
          </a>
        )}
      </section>

      <aside aria-label="Order details" className={cn(card, "space-y-3 lg:self-start")}>
        <h2 className="text-lg font-bold">Your order</h2>
        <ul className="space-y-2 text-sm">
          {o.items.map((i, n) => (
            <li key={n} className="flex justify-between gap-3">
              <span>
                {i.quantity} × {i.name}
                {(i.variantName || i.options.length > 0) && <span className="block opacity-80">{[i.variantName, ...i.options].filter(Boolean).join(" · ")}</span>}
              </span>
              <span className="tabular-nums">{formatMoney(i.lineTotalMinor, o.currency)}</span>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 border-t border-line pt-3 text-sm">
          <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{formatMoney(o.subtotalMinor, o.currency)}</dd></div>
          {o.fulfillment === "delivery" && <div className="flex justify-between"><dt>Delivery</dt><dd className="tabular-nums">{o.deliveryMinor > 0 ? formatMoney(o.deliveryMinor, o.currency) : "Free"}</dd></div>}
          <div className="flex justify-between text-base font-bold"><dt>Total</dt><dd className="tabular-nums">{formatMoney(o.totalMinor, o.currency)}</dd></div>
        </dl>
        <p className="text-sm">
          {o.paymentStatus === "paid" ? "Paid in cash." : o.paymentStatus === "refunded" ? "Paid in cash, then refunded."
            : o.status === "rejected" || o.status === "cancelled" ? "Nothing to pay."
              : `Pay cash ${o.fulfillment === "pickup" ? "when you pick up" : "on delivery"}.`}
        </p>
        <Link href="/" className={brandButton("secondary", "w-full")} style={corner}>Back to the menu</Link>
      </aside>
    </div>
  );
}

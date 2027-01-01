"use client";

import { BagIcon, ScooterIcon, cn } from "@/components/ui";
import { setPreferences, usePreferences, type Fulfillment } from "./cart";

/**
 * Pickup or delivery, chosen up front like on most ordering sites. Remembered in the browser
 * and used by checkout; checkout still lets the customer change it.
 */
export function MethodSwitch({ methods, className }: { methods: Fulfillment[]; className?: string }) {
  const prefs = usePreferences();
  if (methods.length === 0) return null;
  const current = prefs.method && methods.includes(prefs.method) ? prefs.method : methods[0]!;
  return (
    <div role="radiogroup" aria-label="Pickup or delivery" className={cn("inline-flex rounded-full bg-subtle p-1", className)}>
      {methods.map((m) => {
        const Icon = m === "pickup" ? BagIcon : ScooterIcon;
        const on = current === m;
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => setPreferences({ method: m })}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-bold transition",
              on ? "bg-panel text-panel-fg shadow-sm" : "hover:bg-line",
            )}
          >
            <Icon className="size-4" /> {m === "pickup" ? "Pickup" : "Delivery"}
          </button>
        );
      })}
    </div>
  );
}

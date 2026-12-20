"use client";

import { useSyncExternalStore } from "react";
import { cn } from "./cn";
import { MonitorIcon, MoonIcon, SunIcon } from "./icons";
import { THEME_EVENT as EVENT, THEME_KEY as KEY, type ThemeChoice } from "./theme-script";

function read(): ThemeChoice {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

function subscribe(onChange: () => void) {
  addEventListener(EVENT, onChange);
  addEventListener("storage", onChange);
  return () => {
    removeEventListener(EVENT, onChange);
    removeEventListener("storage", onChange);
  };
}

function choose(choice: ThemeChoice) {
  try {
    if (choice === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, choice);
  } catch {
    // Storage blocked: the theme still changes for this page.
    if (choice !== "system") document.documentElement.dataset.theme = choice;
  }
  dispatchEvent(new Event(EVENT));
}

const OPTIONS = [
  { value: "light", label: "Light theme", Icon: SunIcon },
  { value: "dark", label: "Dark theme", Icon: MoonIcon },
  { value: "system", label: "Match system theme", Icon: MonitorIcon },
] as const;

/**
 * Three-way theme switch: light, dark, system. The choice lives in localStorage;
 * ThemeScript (theme-script.tsx) applies it to <html data-theme> on THEME_EVENT.
 */
export function ThemeToggle({ className }: { className?: string }) {
  const current = useSyncExternalStore(subscribe, read, () => "system" as const);
  return (
    <div
      role="radiogroup"
      aria-label="Theme"
      className={cn("inline-flex items-center gap-0.5 rounded-control border border-line bg-subtle p-0.5", className)}
    >
      {OPTIONS.map(({ value, label, Icon }) => {
        const on = current === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={label}
            title={label}
            onClick={() => choose(value)}
            className={cn(
              "grid size-7 place-items-center rounded-[calc(var(--radius-control)-2px)] transition-colors",
              on ? "bg-surface text-ink shadow-card" : "text-ink-faint hover:text-ink",
            )}
          >
            <Icon className="size-3.5" />
          </button>
        );
      })}
    </div>
  );
}

import { cn } from "./cn";

const SIZES = { sm: "size-8 text-xs", md: "size-9 text-sm", lg: "size-12 text-base" } as const;
const TONE_COUNT = 6; // --tone-1 … --tone-6 in app/globals.css

function initials(name: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2);
  return letters.toUpperCase();
}

// FNV-1a: cheap, stable, and spreads short similar strings across the tones.
function toneFor(seed: string) {
  let h = 0x811c9dc5;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return (h % TONE_COUNT) + 1;
}

/** Initials on a tint. The same seed always gets the same tint, in both themes. */
export function Avatar({
  name,
  seed = name,
  size = "md",
  className,
}: {
  name: string;
  seed?: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const tone = toneFor(seed);
  return (
    <span
      aria-hidden="true"
      className={cn("grid shrink-0 place-items-center rounded-control font-semibold", SIZES[size], className)}
      style={{ background: `var(--tone-${tone}-bg)`, color: `var(--tone-${tone}-fg)` }}
    >
      {initials(name)}
    </span>
  );
}

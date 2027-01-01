import type { Badge } from "@repo/core/menu-rules";
import { BADGE_LABELS } from "@repo/core/menu-rules";
import { FlameIcon, LeafIcon, SparkleIcon, StarIcon, TagIcon, cn } from "@/components/ui";

const ICON = { new: SparkleIcon, bestseller: StarIcon, spicy: FlameIcon, deal: TagIcon, vegetarian: LeafIcon } as const;
// Brand tokens only: the accent for what sells, the panel colour for heat, the surface for the rest.
const STYLE: Record<Badge, string> = {
  deal: "bg-accent text-accent-fg",
  bestseller: "bg-accent text-accent-fg",
  spicy: "bg-panel text-panel-fg",
  new: "bg-surface text-ink ring-1 ring-line",
  vegetarian: "bg-surface text-ink ring-1 ring-line",
};

/** An item's badges (ADR-025), as small labelled chips. */
export function ItemBadges({ badges, className }: { badges: readonly Badge[]; className?: string }) {
  if (badges.length === 0) return null;
  return (
    <ul className={cn("flex flex-wrap gap-1.5", className)} aria-label="Labels">
      {badges.map((b) => {
        const Icon = ICON[b];
        return (
          <li key={b} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold shadow-sm", STYLE[b])}>
            <Icon className="size-3.5" /> {BADGE_LABELS[b]}
          </li>
        );
      })}
    </ul>
  );
}

import { cn } from "./cn";
import { MenuBookIcon } from "./icons";

/**
 * The product's mark and name. The name comes from configuration (PRODUCT_NAME), never
 * from code: the product will be renamed, and tenants' brands are separate (spec 7.4).
 */
export function ProductMark({ name, className }: { name: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5 font-semibold tracking-tight", className)}>
      <span aria-hidden="true" className="grid size-8 place-items-center rounded-control bg-accent text-accent-fg shadow-card">
        <MenuBookIcon className="size-4" />
      </span>
      <span>{name}</span>
    </span>
  );
}

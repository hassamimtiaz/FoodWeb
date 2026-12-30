import type { ReactNode } from "react";
import Link from "next/link";
import type { TenantContext } from "@repo/core";
import { ArrowLeftIcon, PageHeader } from "@/components/ui";
import { AdminShell } from "../../../_components/admin-shell";

/** Frame for the inventory's add and detail pages: a back link to the stock list and the title. */
export function InventoryFrame({ ctx, back, title, description, children }: {
  ctx: TenantContext;
  back: string;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AdminShell ctx={ctx} active="inventory">
      <Link href={back} className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeftIcon /> Inventory
      </Link>
      <PageHeader title={title} description={description} />
      {children}
    </AdminShell>
  );
}

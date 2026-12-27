import type { ReactNode } from "react";
import Link from "next/link";
import { forbidden } from "next/navigation";
import type { TenantContext } from "@repo/core";
import { ArrowLeftIcon, PageHeader } from "@/components/ui";
import { AdminShell } from "../../../../_components/admin-shell";

/** Only people who can change the menu may open the add/edit pages (the core checks again). */
export function requireMenuEditor(ctx: TenantContext): void {
  if (!ctx.permissions.has("menu.manage")) forbidden();
}

/** Shared frame for the add and edit item pages. */
export function ItemPageFrame({ ctx, title, description, children }: {
  ctx: TenantContext; title: string; description: string; children: ReactNode;
}) {
  return (
    <AdminShell ctx={ctx} active="menu">
      <Link
        href={`/t/${ctx.tenantId}/menu`}
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink"
      >
        <ArrowLeftIcon /> Menu
      </Link>
      <PageHeader title={title} description={description} />
      <div className="max-w-3xl">{children}</div>
    </AdminShell>
  );
}

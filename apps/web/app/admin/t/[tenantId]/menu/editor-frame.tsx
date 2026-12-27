import type { ReactNode } from "react";
import Link from "next/link";
import { forbidden } from "next/navigation";
import type { AdminModifierGroup, TenantContext } from "@repo/core";
import { describeSelectionRule } from "@repo/core/menu-rules";
import { ArrowLeftIcon, PageHeader } from "@/components/ui";
import { AdminShell } from "../../../_components/admin-shell";
import type { GroupChoice } from "./items/item-form";

/** Only people who can change the menu may open its add/edit pages (the core checks again). */
export function requireMenuEditor(ctx: TenantContext): void {
  if (!ctx.permissions.has("menu.manage")) forbidden();
}

/** Frame for the menu's add and edit pages: a back link, the title and a narrow column. */
export function EditorFrame({ ctx, back, title, description, actions, children }: {
  ctx: TenantContext;
  back: { href: string; label: string };
  title: string;
  description: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <AdminShell ctx={ctx} active="menu">
      <Link href={back.href} className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-ink-muted hover:text-ink">
        <ArrowLeftIcon /> {back.label}
      </Link>
      <PageHeader title={title} description={description} actions={actions} />
      <div className="max-w-3xl">{children}</div>
    </AdminShell>
  );
}

/** Option groups as the item form's picker shows them. */
export const groupChoices = (groups: AdminModifierGroup[]): GroupChoice[] =>
  groups.map((g) => ({ id: g.id, name: g.name, rule: describeSelectionRule(g.minSelections, g.maxSelections) }));

import type { Metadata } from "next";
import Link from "next/link";
import { getBusinessSettings, listModifierGroups } from "@repo/core";
import { formatMoney } from "@repo/core/money";
import { describeSelectionRule } from "@repo/core/menu-rules";
import { Badge, Card, EmptyState, MenuBookIcon, PlusIcon, buttonStyles } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { EditorFrame } from "../editor-frame";

export const metadata: Metadata = { title: "Option groups", robots: { index: false } };

export default async function OptionGroupsPage({ params }: PageProps<"/admin/t/[tenantId]/menu/options">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/menu/options`);
  const [groups, settings] = await Promise.all([
    listModifierGroups(pools().router, ctx),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);
  const canEdit = ctx.permissions.has("menu.manage");
  const addLink = (
    <Link href={`/t/${tenantId}/menu/options/new`} className={buttonStyles()}>
      <PlusIcon /> Add option group
    </Link>
  );

  return (
    <EditorFrame
      ctx={ctx}
      back={{ href: `/t/${tenantId}/menu`, label: "Menu" }}
      title="Option groups"
      description="Choices customers make on an item, such as dips, sauces or add-ons. Create a group once, then add it to any item."
      actions={canEdit && groups.length > 0 ? addLink : undefined}
    >
      {groups.length === 0 ? (
        <Card>
          <EmptyState icon={MenuBookIcon} title="No option groups yet">
            {canEdit ? "For example: Dips with Garlic, Chilli and Mint, or Add-ons with Extra cheese." : "Groups added by the owner or an admin appear here."}
          </EmptyState>
          {canEdit && <div className="flex justify-center pb-10">{addLink}</div>}
        </Card>
      ) : (
        <ul className="space-y-3">
          {groups.map((g) => (
            <li key={g.id}>
              <Card className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="text-[0.9375rem] font-semibold text-ink">
                      {canEdit ? (
                        <Link href={`/t/${tenantId}/menu/options/${g.id}`} className="hover:text-accent hover:underline">{g.name}</Link>
                      ) : g.name}
                    </h2>
                    <p className="mt-0.5 text-sm text-ink-muted">
                      {describeSelectionRule(g.minSelections, g.maxSelections)} · used by {g.itemCount} {g.itemCount === 1 ? "item" : "items"}
                    </p>
                  </div>
                  <Badge>{g.options.length} {g.options.length === 1 ? "option" : "options"}</Badge>
                </div>
                <p className="mt-3 text-sm text-ink">
                  {g.options.map((o, i) => (
                    <span key={o.id} className={o.enabled ? undefined : "text-ink-faint line-through"}>
                      {i > 0 && <span className="text-ink-faint"> · </span>}
                      {o.name}
                      {o.priceDeltaMinor > 0 && <span className="text-ink-muted"> +{formatMoney(o.priceDeltaMinor, settings.currency)}</span>}
                    </span>
                  ))}
                </p>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </EditorFrame>
  );
}

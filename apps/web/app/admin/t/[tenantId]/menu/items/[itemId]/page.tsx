import type { Metadata } from "next";
import { getBusinessSettings, listModifierGroups, getMenuItem, listCategoryOptions } from "@repo/core";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { ItemForm } from "../item-form";
import { EditorFrame, groupChoices, requireMenuEditor } from "../../editor-frame";

export const metadata: Metadata = { title: "Edit item", robots: { index: false } };

export default async function EditItemPage({ params }: PageProps<"/admin/t/[tenantId]/menu/items/[itemId]">) {
  const { tenantId, itemId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/menu/items/${itemId}`);
  requireMenuEditor(ctx);
  // Another business's item, an archived item or a made-up id: all 404 (handleAppError).
  const [item, categories, groups, settings] = await Promise.all([
    getMenuItem(pools().router, ctx, itemId),
    listCategoryOptions(pools().router, ctx),
    listModifierGroups(pools().router, ctx),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);

  return (
    <EditorFrame ctx={ctx} back={{ href: `/t/${tenantId}/menu`, label: "Menu" }} title={item.name} description="Changes apply to new orders only.">
      <ItemForm tenantId={tenantId} item={item} categories={categories} groups={groupChoices(groups)} currency={settings.currency} />
    </EditorFrame>
  );
}

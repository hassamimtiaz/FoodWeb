import type { Metadata } from "next";
import Link from "next/link";
import { getBusinessSettings, listModifierGroups, listCategoryOptions } from "@repo/core";
import { Card, EmptyState, MenuBookIcon, buttonStyles } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { ItemForm } from "../item-form";
import { EditorFrame, groupChoices, requireMenuEditor } from "../../editor-frame";

export const metadata: Metadata = { title: "Add item", robots: { index: false } };

export default async function NewItemPage({ params, searchParams }: PageProps<"/admin/t/[tenantId]/menu/items/new">) {
  const { tenantId } = await params;
  const { category } = await searchParams;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/menu/items/new`);
  requireMenuEditor(ctx);
  const [categories, groups, settings] = await Promise.all([
    listCategoryOptions(pools().router, ctx),
    listModifierGroups(pools().router, ctx),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);
  // Only preselect a category that is really one of this business's live categories.
  const preselected = categories.find((c) => c.id === category)?.id;

  return (
    <EditorFrame ctx={ctx} back={{ href: `/t/${tenantId}/menu`, label: "Menu" }} title="Add item" description="Name, price and optional sizes. You can change everything later.">
      {categories.length === 0 ? (
        <Card>
          <EmptyState icon={MenuBookIcon} title="Add a category first">
            Every item belongs to a category, such as Burgers or Drinks.
          </EmptyState>
          <div className="flex justify-center pb-10">
            <Link href={`/t/${tenantId}/menu`} className={buttonStyles()}>Go to the menu</Link>
          </div>
        </Card>
      ) : (
        <ItemForm tenantId={tenantId} item={null} photo={null} categories={categories} groups={groupChoices(groups)} defaultCategoryId={preselected} currency={settings.currency} />
      )}
    </EditorFrame>
  );
}

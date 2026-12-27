import type { Metadata } from "next";
import Link from "next/link";
import { getBusinessSettings, listCategoryOptions } from "@repo/core";
import { Card, EmptyState, MenuBookIcon, buttonStyles } from "@/components/ui";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { ItemForm } from "../item-form";
import { ItemPageFrame, requireMenuEditor } from "../item-page";

export const metadata: Metadata = { title: "Add item", robots: { index: false } };

export default async function NewItemPage({ params, searchParams }: PageProps<"/admin/t/[tenantId]/menu/items/new">) {
  const { tenantId } = await params;
  const { category } = await searchParams;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/menu/items/new`);
  requireMenuEditor(ctx);
  const [categories, settings] = await Promise.all([
    listCategoryOptions(pools().router, ctx),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);
  // Only preselect a category that is really one of this business's live categories.
  const preselected = categories.find((c) => c.id === category)?.id;

  return (
    <ItemPageFrame ctx={ctx} title="Add item" description="Name, price and optional sizes. You can change everything later.">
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
        <ItemForm tenantId={tenantId} item={null} categories={categories} defaultCategoryId={preselected} currency={settings.currency} />
      )}
    </ItemPageFrame>
  );
}

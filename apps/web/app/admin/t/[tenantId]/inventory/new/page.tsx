import type { Metadata } from "next";
import { forbidden } from "next/navigation";
import { requireTenant } from "@/lib/server/session";
import { InventoryFrame } from "../frame";
import { IngredientForm } from "./ingredient-form";

export const metadata: Metadata = { title: "Add ingredient", robots: { index: false } };

export default async function NewIngredientPage({ params }: PageProps<"/admin/t/[tenantId]/inventory/new">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/inventory/new`);
  if (!ctx.permissions.has("inventory.manage")) forbidden();
  return (
    <InventoryFrame ctx={ctx} back={`/t/${tenantId}/inventory`} title="Add ingredient"
      description="Something you buy or make and use in your menu. You record purchases and stock on its page next.">
      <div className="max-w-2xl"><IngredientForm tenantId={tenantId} /></div>
    </InventoryFrame>
  );
}

import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/server/session";

// Staff who handle orders start on the order queue; everyone else on the menu.
export default async function TenantHome({ params }: PageProps<"/admin/t/[tenantId]">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}`);
  redirect(`/t/${tenantId}/${ctx.permissions.has("order.read") ? "orders" : "menu"}`);
}

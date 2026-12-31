import { redirect } from "next/navigation";
import { requireTenant } from "@/lib/server/session";

// While the business is being set up, owners and admins (branding.manage) start on "Get ready
// to open", which lists what's left. Otherwise owners, admins and branch managers (report.view)
// start on the dashboard; cashier and kitchen staff on the order queue; anyone else on the menu.
export default async function TenantHome({ params }: PageProps<"/admin/t/[tenantId]">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}`);
  const start = ctx.tenantStatus === "onboarding" && ctx.permissions.has("branding.manage")
    ? "launch"
    : ctx.permissions.has("order.read") ? (ctx.permissions.has("report.view") ? "dashboard" : "orders") : "menu";
  redirect(`/t/${tenantId}/${start}`);
}

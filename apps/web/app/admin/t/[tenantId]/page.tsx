import { redirect } from "next/navigation";

// The dashboard arrives with orders (M4); the menu is the only page for now.
export default async function TenantHome({ params }: PageProps<"/admin/t/[tenantId]">) {
  const { tenantId } = await params;
  redirect(`/t/${tenantId}/menu`);
}

import { redirect } from "next/navigation";

/** Settings opens on its first section. */
export default async function SettingsPage({ params }: PageProps<"/admin/t/[tenantId]/settings">) {
  const { tenantId } = await params;
  redirect(`/t/${tenantId}/settings/branding`);
}

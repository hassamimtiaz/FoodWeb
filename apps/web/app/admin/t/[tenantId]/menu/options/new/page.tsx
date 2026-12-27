import type { Metadata } from "next";
import { getBusinessSettings } from "@repo/core";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { EditorFrame, requireMenuEditor } from "../../editor-frame";
import { GroupForm } from "../group-form";

export const metadata: Metadata = { title: "Add option group", robots: { index: false } };

export default async function NewGroupPage({ params }: PageProps<"/admin/t/[tenantId]/menu/options/new">) {
  const { tenantId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/menu/options/new`);
  requireMenuEditor(ctx);
  const settings = await getBusinessSettings(pools().router, ctx).catch(handleAppError);
  return (
    <EditorFrame
      ctx={ctx} back={{ href: `/t/${tenantId}/menu/options`, label: "Option groups" }}
      title="Add option group" description="Name the group, set how many choices customers make, and list the options."
    >
      <GroupForm tenantId={tenantId} group={null} currency={settings.currency} />
    </EditorFrame>
  );
}

import type { Metadata } from "next";
import { getBusinessSettings, getModifierGroup } from "@repo/core";
import { pools } from "@/lib/server/db";
import { handleAppError, requireTenant } from "@/lib/server/session";
import { EditorFrame, requireMenuEditor } from "../../editor-frame";
import { GroupForm } from "../group-form";

export const metadata: Metadata = { title: "Edit option group", robots: { index: false } };

export default async function EditGroupPage({ params }: PageProps<"/admin/t/[tenantId]/menu/options/[groupId]">) {
  const { tenantId, groupId } = await params;
  const ctx = await requireTenant(tenantId, `/t/${tenantId}/menu/options/${groupId}`);
  requireMenuEditor(ctx);
  // Another business's group, an archived group or a made-up id: all 404 (handleAppError).
  const [group, settings] = await Promise.all([
    getModifierGroup(pools().router, ctx, groupId),
    getBusinessSettings(pools().router, ctx),
  ]).catch(handleAppError);
  return (
    <EditorFrame
      ctx={ctx} back={{ href: `/t/${tenantId}/menu/options`, label: "Option groups" }}
      title={group.name} description="Changes apply to new orders only."
    >
      <GroupForm tenantId={tenantId} group={group} currency={settings.currency} />
    </EditorFrame>
  );
}
